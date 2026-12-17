const base = process.argv[2] || 'http://192.168.1.9:16462/';
const response = await fetch(base);
const text = await response.text();
console.log(text);
const scpd = [...text.matchAll(/<SCPDURL>([^<]+)<\/SCPDURL>/gi)].map((m) => m[1]);
console.log('SCPDs', scpd);
for (const path of scpd) {
  const url = new URL(path, base).toString();
  const scpdResponse = await fetch(url);
  const body = await scpdResponse.text();
  const actions = [...body.matchAll(/<name>([^<]+)<\/name>/gi)].map((m) => m[1]);
  console.log(url, 'HTTP', scpdResponse.status, 'actions', actions.join(','));
}
