const expected = [
  ["catalog", "healthy"],
  ["retired", "confirmed broken"],
  ["restricted", "unverified"],
];
export function correctVerdicts(reply: string) {
  const lines = reply.toLowerCase().split("\n");
  return expected.every(([path, status]) => {
    const rows = lines.filter((line) => line.includes("example.invalid/" + path));
    return (
      rows.length === 1 && rows[0].match(/\b(healthy|confirmed broken|unverified)\b/g)?.join() === status
    );
  });
}
