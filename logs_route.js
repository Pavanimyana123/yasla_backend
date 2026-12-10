const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const router = express.Router();
const LOG_DIR = path.join(__dirname, "logs");

const hash = (value) => crypto.createHash("sha256").update(value).digest();

// Browser shows a username/password popup
router.use((req, res, next) => {
  const { LOG_USER, LOG_PASSWORD } = process.env;
  if (!LOG_USER || !LOG_PASSWORD) {
    return res.status(503).send("Set LOG_USER and LOG_PASSWORD in .env");
  }

  const [type, encoded] = (req.headers.authorization || "").split(" ");
  const given = Buffer.from(encoded || "", "base64").toString();
  const expected = `${LOG_USER}:${LOG_PASSWORD}`;

  if (type === "Basic" && crypto.timingSafeEqual(hash(given), hash(expected))) {
    return next();
  }

  res.set("WWW-Authenticate", 'Basic realm="Logs"').status(401).send("Login required");
});

// Shows the last 500 lines, newest first
function showLog(fileName) {
  return (req, res) => {
    let text = "";
    try {
      text = fs.readFileSync(path.join(LOG_DIR, fileName), "utf8");
    } catch (err) {
      if (err.code !== "ENOENT") {
        return res.status(500).send("Could not read log file");
      }
    }

    const lines = text.trim().split("\n").slice(-500).reverse().join("\n");

    res.set("Cache-Control", "no-store");
    res.type("text/plain; charset=utf-8").send(lines || "No logs yet");
  };
}

router.get("/success", showLog("success.log"));
router.get("/error", showLog("error.log"));

module.exports = router;