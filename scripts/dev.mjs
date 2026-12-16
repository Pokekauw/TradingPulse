import { spawn } from 'node:child_process';

const apiPort = process.env.TELEGRAM_API_PORT ?? '8787';
const env = { ...process.env, TELEGRAM_API_PORT: apiPort };
const processes = [
  spawn(process.execPath, ['server/telegram.mjs'], { env, stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '0.0.0.0'], { env, stdio: 'inherit' }),
];

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of processes) {
    if (child.exitCode === null && !child.killed) child.kill('SIGTERM');
  }
  const force = setTimeout(() => {
    for (const child of processes) {
      if (child.exitCode === null) child.kill('SIGKILL');
    }
  }, 5000);
  force.unref();
}

for (const child of processes) {
  child.on('error', error => {
    console.error(`Could not start a TradePulse service: ${error.message}`);
    stop(1);
  });
  child.on('exit', (code, signal) => {
    if (!stopping) stop(code ?? (signal ? 1 : 0));
  });
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
