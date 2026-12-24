// Windows shell for Server Controller: its own window around the local web app.
// Compiled with the C# compiler that ships with Windows (C# 5 syntax only).
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

static class App
{
    const string Url = "http://127.0.0.1:4777/";
    const string Title = "Server Controller";

    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string name);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int value, int size);

    [STAThread]
    static void Main()
    {
        bool first;
        using (new Mutex(true, "ServerControllerApp", out first))
        {
            if (!first)   // already open: bring that window forward
            {
                IntPtr h = FindWindow(null, Title);
                if (h != IntPtr.Zero) { ShowWindow(h, 9); SetForegroundWindow(h); }
                return;
            }
            SetProcessDPIAware();
            Application.EnableVisualStyles();
            // The exe lives in <app>\dist, the web app in <app>.
            string root = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, ".."));
            Process backend = null;
            try
            {
                if (!Ready())
                {
                    backend = Process.Start(new ProcessStartInfo("node", "server.js") { WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true });
                    for (int i = 0; i < 50 && !Ready(); i++) Thread.Sleep(200);
                }
                if (!Ready()) { Fail("The background service did not start. Check that Node.js is installed and port 4777 is free."); return; }
                Application.Run(Window(root));
            }
            catch (Exception e) { Fail(e.Message); }
            finally
            {
                // Only our own node process. Servers you started keep running.
                try { if (backend != null && !backend.HasExited) backend.Kill(); } catch { }
            }
        }
    }

    static void Fail(string message) { MessageBox.Show(message, Title, MessageBoxButtons.OK, MessageBoxIcon.Warning); }

    static bool Ready()
    {
        try
        {
            var req = (HttpWebRequest)WebRequest.Create(Url);
            req.Timeout = 1500; req.Proxy = null;
            using (var res = req.GetResponse()) using (var r = new StreamReader(res.GetResponseStream()))
                return r.ReadToEnd().Contains("<title>Servers</title>");
        }
        catch { return false; }
    }

    static Form Window(string root)
    {
        var dark = Color.FromArgb(0x14, 0x15, 0x17);
        var area = Screen.PrimaryScreen.WorkingArea;
        var form = new Form { Text = Title, BackColor = dark, StartPosition = FormStartPosition.CenterScreen,
            Size = new Size(Math.Min(area.Width * 4 / 5, 1600), area.Height * 9 / 10), MinimumSize = new Size(520, 480),
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath) };
        var web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = dark };
        form.Controls.Add(web);
        form.HandleCreated += delegate { int on = 1; DwmSetWindowAttribute(form.Handle, 20, ref on, 4); };   // dark title bar
        // Stop drawing and release memory while minimised.
        form.Resize += delegate
        {
            if (web.CoreWebView2 == null) return;
            bool hidden = form.WindowState == FormWindowState.Minimized;
            web.Visible = !hidden;
            web.CoreWebView2.MemoryUsageTargetLevel = hidden ? CoreWebView2MemoryUsageTargetLevel.Low : CoreWebView2MemoryUsageTargetLevel.Normal;
        };
        form.Load += async delegate
        {
            try
            {
                var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(root, "data", "webview2"), null);
                await web.EnsureCoreWebView2Async(env);
                web.CoreWebView2.Settings.AreDevToolsEnabled = false;
                web.CoreWebView2.Settings.IsStatusBarEnabled = false;
                // The page says which theme it is in; match the title bar and background.
                web.CoreWebView2.WebMessageReceived += delegate(object s, CoreWebView2WebMessageReceivedEventArgs e)
                {
                    string msg = e.TryGetWebMessageAsString();
                    if (msg == "pick-folder") { form.BeginInvoke(new Action(delegate { PickFolder(form, web); })); return; }
                    bool light = msg == "light";
                    int on = light ? 0 : 1; DwmSetWindowAttribute(form.Handle, 20, ref on, 4);
                    form.BackColor = web.DefaultBackgroundColor = light ? Color.White : dark;
                };
                // "View" and port links open in the normal browser.
                web.CoreWebView2.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs e) { e.Handled = true; OpenOutside(e.Uri); };
                web.CoreWebView2.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs e)
                {
                    if (!e.Uri.StartsWith(Url)) { e.Cancel = true; OpenOutside(e.Uri); }
                };
                web.CoreWebView2.Navigate(Url);
            }
            catch (Exception ex) { Fail(ex.Message); form.Close(); }
        };
        return form;
    }

    static void PickFolder(Form owner, WebView2 web)
    {
        using (var d = new FolderBrowserDialog { Description = "Choose the project folder", ShowNewFolderButton = false })
            if (d.ShowDialog(owner) == DialogResult.OK) web.CoreWebView2.PostWebMessageAsString("folder:" + d.SelectedPath);
    }

    static void OpenOutside(string uri)
    {
        if (uri.StartsWith("http://") || uri.StartsWith("https://")) Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true });
    }
}
