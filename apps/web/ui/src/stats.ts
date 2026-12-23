export function formatElapsedTime(ms: number): string {
  const totalSeconds = Math.floor(Math.max(0, ms) / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (totalMinutes < 60) return `${totalMinutes}m ${seconds}s`;
  return `${Math.floor(totalMinutes / 60)}h ${totalMinutes % 60}m ${seconds}s`;
}

export function formatTokenCount(tokens: number): string {
  const value = Math.floor(tokens);
  if (value < 1_000) return String(value);
  const unit = value < 1_000_000 ? 1_000 : value < 1_000_000_000 ? 1_000_000 : 1_000_000_000;
  const units = Math.floor(value / unit);
  const decimals = unit === 1_000 || units >= 100 ? 1 : units >= 10 ? 2 : 3;
  const scale = 10 ** decimals;
  const shown = (Math.floor(value / (unit / scale)) / scale).toFixed(decimals);
  return `${shown}${unit === 1_000 ? "k" : unit === 1_000_000 ? "m" : "b"}`;
}

export function formatTokensPerSecond(tokensPerSecond: number): string {
  if (tokensPerSecond >= 10) return String(Math.round(tokensPerSecond));
  const speed = Math.max(0.1, Math.round(tokensPerSecond * 10) / 10);
  return Number.isInteger(speed) ? String(speed) : speed.toFixed(1);
}
