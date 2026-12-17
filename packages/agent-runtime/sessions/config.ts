export function eveOrigin() {
  const port = process.env.PORT || "3211";
  if (!/^\d+$/.test(port)) throw Error("Invalid local Eve port");
  return "http://127.0.0.1:" + port;
}
