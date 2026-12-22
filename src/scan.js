'use strict';
const { execFile } = require('child_process');
const path = require('path');

const SCRIPT = path.join(__dirname, 'scan.ps1');

function scanRaw() {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT],
      { maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout: 30000, encoding: 'utf8' },
      (err, stdout, stderr) => {
        if (err) return reject(new Error('Process scan failed: ' + (stderr || err.message).trim().slice(0, 300)));
        try { const j = JSON.parse(stdout.replace(/^\uFEFF/, '')); j.cwd = j.cwd || {}; resolve(j); }
        catch (e) { reject(new Error('Process scan returned unreadable output')); }
      });
  });
}
module.exports = { scanRaw };
