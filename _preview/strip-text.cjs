const fs = require("fs");
let h = fs.readFileSync(process.argv[2], "utf8");
h = h.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, String.fromCharCode(39)).replace(/&quot;/g, String.fromCharCode(34)).replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
fs.writeFileSync(process.argv[3], h);
console.log("chars", h.length);
