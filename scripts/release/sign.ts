/// SmartScreen trusts a signed binary and the publisher's reputation; nothing in
/// this tree can earn that. Set MAOTA_SIGN_CERT (plus MAOTA_SIGN_PASSWORD when
/// the certificate has one) and the artifact is signed; otherwise it ships
/// unsigned and Windows may ask the user to confirm.
import { spawnSync } from "node:child_process";
import { basename } from "node:path";
import { line } from "../status.ts";

export function sign(file: string): void {
  const cert = process.env.MAOTA_SIGN_CERT ?? "";
  if (cert === "") return;
  const args = [
    "sign",
    "/fd",
    "SHA256",
    "/td",
    "SHA256",
    "/tr",
    process.env.MAOTA_SIGN_TIMESTAMP ?? "http://timestamp.digicert.com",
    "/f",
    cert,
  ];
  if ((process.env.MAOTA_SIGN_PASSWORD ?? "") !== "") args.push("/p", process.env.MAOTA_SIGN_PASSWORD!);
  args.push(file);
  line("Signing", basename(file));
  const result = spawnSync(process.env.MAOTA_SIGNTOOL ?? "signtool", args, {
    encoding: "utf8",
    stdio: "inherit",
  });
  if ((result.status ?? 1) !== 0) throw new Error(`desktop: signing ${file} failed`);
}
