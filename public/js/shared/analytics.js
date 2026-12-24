{
  const token = document.currentScript?.dataset.token;
  const allowed = () => {
    try {
      return localStorage.getItem('bt:v1:nostats') !== 'true';
    } catch {
      return false;
    }
  };
  if (token && !location.hash.includes('=') && !navigator.globalPrivacyControl && allowed()) {
    const beacon = document.createElement('script');
    beacon.type = 'module';
    beacon.src = 'https://static.cloudflareinsights.com/beacon.min.js';
    beacon.dataset.cfBeacon = JSON.stringify({ token, spa: false });
    document.head.append(beacon);
  }
}
