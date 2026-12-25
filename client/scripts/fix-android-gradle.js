const fs = require("fs");
const path = require("path");

const pluginGradlePath = path.resolve(
  __dirname,
  "..",
  "android",
  "capacitor-cordova-android-plugins",
  "build.gradle"
);

if (fs.existsSync(pluginGradlePath)) {
  let content = fs.readFileSync(pluginGradlePath, "utf8");
  const updated = content
    .replace(/\r?\n\s*flatDir\s*\{\s*\r?\n\s*dirs\s+[^\r\n]+\r?\n\s*\}/g, "")
    .replace(
      "fileTree(dir: 'src/main/libs', include: ['*.jar'])",
      "fileTree(dir: 'src/main/libs', include: ['*.jar', '*.aar'])"
    );

  if (updated !== content) {
    fs.writeFileSync(pluginGradlePath, updated, "utf8");
    console.log("Removed flatDir warning from capacitor-cordova-android-plugins/build.gradle");
  }
}
