export const colored = Boolean(process.stdout.isTTY) && (process.env.NO_COLOR ?? "") === "";

function paint(code: string, text: string): string {
  return colored ? `\x1b[${code}m${text}\x1b[0m` : text;
}

export function status(label: string): string {
  return `${" ".repeat(Math.max(0, 12 - label.length))}${paint("1;32", label)}`;
}

export function failure(message: string): string {
  return `${paint("1;31", "error:")} ${message}`;
}

export function line(label: string, message: string): void {
  process.stdout.write(`${status(label)} ${message}\n`);
}
