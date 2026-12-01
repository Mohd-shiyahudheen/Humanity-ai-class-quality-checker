import { spawn } from "node:child_process";

export interface RunOptions {
  timeoutMs: number;
  /** Called for each stderr line. ffmpeg writes progress and filter output there. */
  onStderrLine?: (line: string) => void;
  maxStdoutBytes?: number;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderrTail: string;
}

/**
 * Spawn a media tool with an argument array (never a shell). Output is streamed line by
 * line so memory stays flat regardless of input length.
 */
export function run(cmd: string, args: string[], opts: RunOptions): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    const maxStdout = opts.maxStdoutBytes ?? 2 * 1024 * 1024;
    let stdout = "";
    let stderrBuf = "";
    let tail: string[] = [];

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`${cmd} timed out`));
    }, opts.timeoutMs);

    child.stdout.setEncoding("utf8").on("data", (d: string) => {
      if (stdout.length < maxStdout) stdout += d;
    });
    child.stderr.setEncoding("utf8").on("data", (d: string) => {
      stderrBuf += d;
      const lines = stderrBuf.split(/\r?\n|\r/);
      stderrBuf = lines.pop() ?? "";
      for (const line of lines) {
        opts.onStderrLine?.(line);
        tail.push(line);
        if (tail.length > 40) tail = tail.slice(-20);
      }
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (stderrBuf) opts.onStderrLine?.(stderrBuf);
      resolve({ code, stdout, stderrTail: tail.slice(-20).join("\n") });
    });
  });
}
