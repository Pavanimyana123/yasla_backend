const express = require("express");
const cors = require("cors");
const path = require("path");
require("dotenv").config();

const ccavenueRoutes = require("./ccavenue");
const logsRoute = require("./logs_route");

// ✅ ADD THIS LINE (IMPORTANT)
require("./cron_split_payouts");

const app = express();

// 🔥 FIX: Configure CORS properly for Razorpay
app.use(cors({
  origin: [
    'https://api.razorpay.com',
    'https://checkout.razorpay.com',
    'http://localhost:3000',
    'http://localhost:3001',
    'http://localhost:8081',
    'http://localhost:8080'
  ],
  credentials: true,
  exposedHeaders: ['x-rtb-fingerprint-id']
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api", ccavenueRoutes);
app.use("/logs", logsRoute);

app.listen(5000, () => {
  console.log("🚀 Server running on http://localhost:5000");
});