import { copyFileSync } from "node:fs";
const files = [
  ["node_modules/chart.js/dist/chart.umd.min.js", "www/vendor/chart.umd.min.js"],
  ["node_modules/xlsx/dist/xlsx.mini.min.js", "www/vendor/xlsx.mini.min.js"],
  ["node_modules/jspdf/dist/jspdf.umd.min.js", "www/vendor/jspdf.umd.min.js"],
];
for (const [a, b] of files) copyFileSync(a, b);
console.log("vendor ok");
