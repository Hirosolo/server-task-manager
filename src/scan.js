'use strict';
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const SCRIPT = path.join(__dirname, 'scan.ps1');
const EXE = path.join(__dirname, '..', 'dist', 'scan.exe');   // built with the Windows app

const parse = (text) => { const j = JSON.parse(text.replace(/^\uFEFF/, '')); if (j.error) throw new Error(j.error); j.cwd = j.cwd || {}; return j; };

// The compiled scanner stays running, which costs far less than starting PowerShell each time.
let worker = null, buffer = '';
const waiting = [];
function start() {
  worker = spawn(EXE, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  worker.stdout.setEncoding('utf8');
  worker.stdout.on('data', (chunk) => {
    buffer += chunk;
    for (let i; (i = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(i + 1)) {
      const w = waiting.shift(); if (!w) continue;
      try { w.resolve(parse(buffer.slice(0, i))); } catch (e) { w.reject(new Error('Process scan failed: ' + e.message)); }
    }
  });
  const gone = () => { worker = null; buffer = ''; for (const w of waiting.splice(0)) w.reject(new Error('Process scanner stopped')); };
  worker.on('error', gone); worker.on('exit', gone);
  worker.stdin.on('error', () => {});
}
function fromWorker() {
  return new Promise((resolve, reject) => {
    if (!worker) start();
    waiting.push({ resolve, reject });
    worker.stdin.write('\n');
  });
}

function fromScript() {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT],
      { maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout: 30000, encoding: 'utf8' },
      (err, stdout, stderr) => {
        if (err) return reject(new Error('Process scan failed: ' + (stderr || err.message).trim().slice(0, 300)));
        try { resolve(parse(stdout)); }
        catch (e) { reject(new Error('Process scan returned unreadable output')); }
      });
  });
}

const scanRaw = () => (fs.existsSync(EXE) ? fromWorker().catch(fromScript) : fromScript());
module.exports = { scanRaw };
