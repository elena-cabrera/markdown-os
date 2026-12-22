(() => {
  const nav = navigator;
  const platform = nav.userAgentData?.platform || nav.platform || "";
  const touchMac = /mac/i.test(platform) && nav.maxTouchPoints > 1;
  let os = "other";
  if (touchMac || /iPhone|iPad|iPod|Android/.test(nav.userAgent)) os = "mobile";
  else if (/mac/i.test(platform)) os = "mac";
  else if (/win/i.test(platform)) os = "windows";
  document.documentElement.dataset.os = os;
})();
