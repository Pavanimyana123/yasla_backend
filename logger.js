const fs = require("fs");
const path = require("path");

const LOG_DIR = path.join(__dirname, "logs");

function write(fileName, level, message, data) {
  const time = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
  let line = `[${time}] [${level}] ${message}`;

  // Logging must never break the payout flow, so all failures are caught here
  try {
    if (data !== undefined) line += ` | ${JSON.stringify(data)}`;
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(path.join(LOG_DIR, fileName), line + "\n");
  } catch (err) {
    console.error("Log write failed:", err.message);
  }

  console.log(line);
}

module.exports = {
  success: (message, data) => write("success.log", "SUCCESS", message, data),
  error: (message, data) => write("error.log", "ERROR", message, data),
};