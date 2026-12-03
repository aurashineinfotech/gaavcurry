try { process.loadEnvFile(); } catch (_) {}

const token = process.env.WHATSAPP_ACCESS_TOKEN;
const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
if (!token || !phoneId) {
  console.error('Missing WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID in .env / environment.');
  process.exit(1);
}
const version = process.env.WHATSAPP_API_VERSION || 'v21.0';

async function updateProfile() {
  const url = `https://graph.facebook.com/${version}/${phoneId}/whatsapp_business_profile`;
  const body = {
    messaging_product: 'whatsapp',
    about: 'Gaav Curry • Authentic Maharashtrian Taste',
    description: 'Gaav Curry (Chandivali, Powai) - Pure village style Bhakari, Gavran Chicken, Mutton, Kombdi Vade & Coastal Fish Thalis.',
    address: 'Shop 4, Nahar Amrit Shakti Road, Chandivali, Powai, Mumbai - 400072',
    vertical: 'RESTAURANT'
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });

  const data = await res.json();
  console.log('Update WhatsApp Business Profile result:', JSON.stringify(data, null, 2));
}

updateProfile();
