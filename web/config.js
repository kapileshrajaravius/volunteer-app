// Where the web app finds the server. Change this to your server's address
// after you deploy it (Nest, a cloud VM, wherever it runs).
// For local testing the server runs on http://localhost:3000.
window.APP_CONFIG = {
  API_BASE: location.hostname === "localhost" || location.hostname === "127.0.0.1"
    ? "http://localhost:3000"
    : "https://REPLACE-WITH-YOUR-SERVER", // e.g. https://volunteer-alerts.hackclub.app
};
