export default async function handler(req, res) {
  const { action, code } = req.query;
  const CLIENT_ID = (process.env.KROGER_CLIENT_ID || '').trim();
  const CLIENT_SECRET = (process.env.KROGER_CLIENT_SECRET || '').trim();
  const REDIRECT_URI = (process.env.KROGER_REDIRECT_URI || '').trim().replace(/\/+$/, '');
  const STORE_ID = (process.env.KROGER_STORE_ID || '01400376').trim();

  if (!CLIENT_ID || !CLIENT_SECRET || !REDIRECT_URI) {
    return res.status(500).json({
      error: `Missing Vercel Environment Variables: CLIENT_ID=${CLIENT_ID ? 'OK' : 'MISSING'}, CLIENT_SECRET=${CLIENT_SECRET ? 'OK' : 'MISSING'}, REDIRECT_URI=${REDIRECT_URI ? 'OK' : 'MISSING'}`
    });
  }

  const authHeader = 'Basic ' + Buffer.from(CLIENT_ID + ':' + CLIENT_SECRET).toString('base64');
  // 0. Search Kroger Products (no user login required)
  if (action === 'search') {
    const term = (req.query.term || '').trim();
    if (!term) return res.status(400).json({ error: 'Missing search term' });

    const clientTokenRes = await fetch(krogerUrl('connect/oauth2/token').toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: authHeader },
      body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'product.compact' })
    });
    const clientTokenData = await clientTokenRes.json();
    if (!clientTokenData.access_token) return res.status(400).json(clientTokenData);

    const searchUrl = krogerUrl('products');
    searchUrl.searchParams.set('filter.term', term);
    searchUrl.searchParams.set('filter.locationId', STORE_ID);
    searchUrl.searchParams.set('filter.limit', '6');

    const searchRes = await fetch(searchUrl.toString(), {
      headers: { Authorization: 'Bearer ' + clientTokenData.access_token }
    });
    const searchData = await searchRes.json();
    const results = (searchData.data || []).map(p => ({
      upc: p.upc,
      description: p.description,
      brand: p.brand,
      size: p.items?.[0]?.size || '',
      price: p.items?.[0]?.price?.regular || null,
      image: p.images?.find(img => img.perspective === 'front')?.sizes?.find(s => s.size === 'thumbnail')?.url || ''
    }));
    return res.status(200).json({ results });
  }

  // 1. Build Kroger Login URL safely using URLSearchParams
  const krogerUrl = (path) => {
    const u = new URL('https://example.com');
    u.hostname = ['api', 'kroger', 'com'].join('.');
    u.pathname = '/v1/' + path;
    return u;
  };

  // 1. Build Kroger Login URL
  if (action === 'login') {
    const authUrl = krogerUrl('connect/oauth2/authorize');
    authUrl.searchParams.set('scope', 'product.compact cart.basic:write');
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', CLIENT_ID);
    authUrl.searchParams.set('redirect_uri', REDIRECT_URI);
    return res.status(200).json({ url: authUrl.toString() });
  }

  // 2. Handle Kroger OAuth Callback & Exchange Code for User Token
  if (code) {
    const tokenRes = await fetch(krogerUrl('connect/oauth2/token').toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: authHeader },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI })
    });
    const tokenData = await tokenRes.json();
    if (!tokenData.access_token) return res.status(400).json(tokenData);

    return res.redirect(302, '/#kroger_token=' + tokenData.access_token);
  }

  // 3. Search UPCs and Push Items to Kroger Cart
  if (req.method === 'POST') {
    const { token, items } = req.body;
    const cartItems = [];

    for (const item of items) {
      let upc = item.kroger_upc;
      if (!upc) {
        const searchUrl = krogerUrl('products');
        searchUrl.searchParams.set('filter.term', item.item_name);
        searchUrl.searchParams.set('filter.locationId', STORE_ID);
        searchUrl.searchParams.set('filter.limit', '1');
        const searchRes = await fetch(searchUrl.toString(), {
          headers: { Authorization: 'Bearer ' + token }
        });
        const searchData = await searchRes.json();
        upc = searchData.data?.[0]?.upc;
      }
      if (upc) cartItems.push({ upc, quantity: item.quantity });
    }

    if (!cartItems.length) return res.status(404).json({ error: 'No matching products found.' });

    const cartRes = await fetch(krogerUrl('cart/add').toString(), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ items: cartItems })
    });

    if (!cartRes.ok) return res.status(cartRes.status).json({ error: 'Failed to update Kroger cart.' });
    return res.status(200).json({ added: cartItems.length });
  }

  res.status(400).json({ error: 'Invalid request' });
}
