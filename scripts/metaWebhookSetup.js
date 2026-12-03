try { process.loadEnvFile(); } catch (_) {}

const appId = process.env.META_APP_ID;
const appSecret = process.env.META_APP_SECRET;
const appToken = `${appId}|${appSecret}`;
const wabaId = process.env.WABA_ID;
const systemToken = process.env.WHATSAPP_ACCESS_TOKEN;
const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
const version = process.env.WHATSAPP_API_VERSION || 'v21.0';

async function updateWebhookUrl(publicBaseUrl) {
  const cleanUrl = publicBaseUrl.replace(/\/$/, "");
  const callbackUrl = `${cleanUrl}/api/webhooks/whatsapp`;
  console.log(`Setting Meta Webhook Callback URL to: ${callbackUrl}`);

  const params = new URLSearchParams({
    object: "whatsapp_business_account",
    callback_url: callbackUrl,
    verify_token: verifyToken,
    fields: "messages,message_template_status_update",
    access_token: appToken
  });

  const res = await fetch(`https://graph.facebook.com/${version}/${appId}/subscriptions`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString()
  });

  const data = await res.json();
  console.log("Meta API Response:", JSON.stringify(data, null, 2));

  if (data.success) {
    console.log("✅ Meta Webhook successfully updated & verified by Meta!");
    // Ensure WABA subscribed apps
    const subRes = await fetch(`https://graph.facebook.com/${version}/${wabaId}/subscribed_apps`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ access_token: systemToken })
    });
    const subData = await subRes.json();
    console.log("WABA Subscribed Apps status:", JSON.stringify(subData, null, 2));
  } else {
    console.error("❌ Failed to update Meta Webhook:", data);
  }
}

const targetUrl = process.argv[2];
if (targetUrl) {
  updateWebhookUrl(targetUrl);
} else {
  (async () => {
    const res = await fetch(`https://graph.facebook.com/${version}/${appId}/subscriptions?access_token=${appToken}`);
    const data = await res.json();
    console.log("Active Subscriptions on Meta:", JSON.stringify(data, null, 2));
  })();
}
