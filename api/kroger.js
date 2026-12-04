export default async function handler(req, res) {
  const { action, code } = req.query;
  const CLIENT_ID = (process.env.KROGER_CLIENT_ID || '').trim();
  const CLIENT_SECRET = (process.env.KROGER_CLIENT_SECRET || '').trim();
  const REDIRECT_URI = (process.env.KROGER_REDIRECT_URI || '').trim();
  const STORE_ID = (process.env.KROGER_STORE_ID || '01400376').trim();

  // Safety check: display a clear message if any Vercel variable is missing
  if (!CLIENT_ID || !CLIENT_SECRET || !REDIRECT_URI) {
    return res.status(500).send(
      `Missing Vercel Environment Variables: ` +
      `CLIENT_ID=${CLIENT_ID ? 'OK' : 'MISSING'}, ` +
      `CLIENT_SECRET=${CLIENT_SECRET ? 'OK' : 'MISSING'}, ` +
      `REDIRECT_URI=${REDIRECT_URI ? 'OK' : 'MISSING'}`
    );
  }
    if (action === 'test') {
    const scope = encodeURIComponent('product.compact cart.basic:write');
    const loginUrl = `https://kroger.com{scope}&response_type=code&client_id=${encodeURIComponent(CLIENT_ID)}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}`;
    return res.status(200).json({
      client_id_preview: CLIENT_ID.slice(0, 8) + '...',
      redirect_uri: REDIRECT_URI,
      login_url: loginUrl
    });
  }

  const authHeader = 'Basic ' + Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');

  // 1. Redirect user to Kroger Login
  if (action === 'login') {
    const scope = encodeURIComponent('product.compact cart.basic:write');
    const url = `https://kroger.com{scope}&response_type=code&client_id=${encodeURIComponent(CLIENT_ID)}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}`;
    return res.redirect(302, url);
  }

  // 2. Handle Kroger OAuth Callback & Exchange Code for User Token
  if (code) {
    const tokenRes = await fetch('https://kroger.com', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: authHeader },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI })
    });
    const tokenData = await tokenRes.json();
    if (!tokenData.access_token) return res.status(400).json(tokenData);

    return res.redirect(302, `/#kroger_token=${tokenData.access_token}`);
  }

  // 3. Search UPCs and Push Items to Kroger Cart
  if (req.method === 'POST') {
    const { token, items } = req.body;
    const cartItems = [];

    for (const item of items) {
      let upc = item.kroger_upc;
      if (!upc) {
        const searchRes = await fetch(
          `https://kroger.com{encodeURIComponent(item.item_name)}&filter.locationId=${STORE_ID}&filter.limit=1`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        const searchData = await searchRes.json();
        upc = searchData.data?.[0]?.upc;
      }
      if (upc) cartItems.push({ upc, quantity: item.quantity });
    }

    if (!cartItems.length) return res.status(404).json({ error: 'No matching products found.' });

    const cartRes = await fetch('https://kroger.com', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ items: cartItems })
    });

    if (!cartRes.ok) return res.status(cartRes.status).json({ error: 'Failed to update Kroger cart.' });
    return res.status(200).json({ added: cartItems.length });
  }

  res.status(400).json({ error: 'Invalid request' });
}
