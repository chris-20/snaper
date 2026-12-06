// Beispiel-Hook: bekommt das Ereignis als JSON auf stdin.
// Exit 2 = blockieren, JSON {"messages": [...]} auf stdout = ersetzen.
let input = "";
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", () => {
  const { messages } = JSON.parse(input);
  const fixed = messages.map((m) => m.replace(/\b(haha)(\s+haha)+\b/gi, "$1"));
  process.stdout.write(JSON.stringify({ messages: fixed }));
});
