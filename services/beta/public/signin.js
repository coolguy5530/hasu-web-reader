// The beta's sign-in page (server.mjs serves it at whatever address was opened): Sign in with Google, then
// reload the same address, which the server now answers with the site.
const $ = (sel) => document.querySelector(sel);
const { clientId, devLogin } = document.body.dataset;

function showError(message) {
  $("#error").textContent = message;
  $("#error").hidden = false;
  $("#other").hidden = false;
}

async function signIn(path, body) {
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return showError(data.error || `Sign-in failed (HTTP ${res.status}).`);
  location.reload();
}

$("#other button").onclick = () => {
  window.google?.accounts?.id?.disableAutoSelect();
  $("#error").hidden = true;
  $("#other").hidden = true;
  window.google?.accounts?.id?.prompt();
};

if (devLogin) {
  $("#gsi").innerHTML = `<button type="button" id="dev">Dev sign-in (localhost only)</button>`;
  $("#dev").onclick = () => signIn("/auth/dev", {});
} else if (!clientId) {
  showError("Sign-in isn't set up on this server.");
} else {
  const start = () => {
    google.accounts.id.initialize({ client_id: clientId, callback: (r) => signIn("/auth/google", { credential: r.credential }), auto_select: true });
    google.accounts.id.renderButton($("#gsi"), { theme: "filled_black", size: "large", text: "signin_with", shape: "pill" });
    google.accounts.id.prompt();
  };
  if (window.google?.accounts?.id) start();
  else window.addEventListener("load", start, { once: true });
}
