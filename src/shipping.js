// Shipping cost by delivery method and ZIP. Pure functions: no React, no Firebase.
// getShipCost is a verbatim copy of the customer page's (src/novo-market-v2.jsx); that copy goes away in a later batch.

export const FREE_SHIP = 150;
export const SHIP_DEFAULT = 13.00;
export const getShipCost = (zip) => {
  if (!zip || zip.length < 3) return SHIP_DEFAULT;
  const prefix = parseInt(zip.substring(0, 3), 10);
  if (isNaN(prefix)) return SHIP_DEFAULT;
  // California (900-961)
  if (prefix >= 900 && prefix <= 961) return 9.00;
  // Texas (733-738, 739, 750-799)
  if ((prefix >= 733 && prefix <= 739) || (prefix >= 750 && prefix <= 799)) return 11.00;
  // East Coast — NY/NJ/PA/CT/MA/MD/VA/DC area
  if ((prefix >= 100 && prefix <= 149) || // NY
      (prefix >= 70 && prefix <= 89) ||   // NJ
      (prefix >= 150 && prefix <= 196) || // PA
      (prefix >= 60 && prefix <= 69) ||   // CT
      (prefix >= 10 && prefix <= 27) ||   // MA
      (prefix >= 206 && prefix <= 219) || // MD/DC
      (prefix >= 220 && prefix <= 246))   // VA
    return 13.00;
  // Pacific NW — WA/OR (970-994)
  if (prefix >= 970 && prefix <= 994) return 10.00;
  // Mountain — AZ/NV/UT/CO/NM (800-899)
  if (prefix >= 800 && prefix <= 899) return 11.00;
  // Midwest — IL/OH/MI/MN/WI/IN/MO (430-658)
  if (prefix >= 430 && prefix <= 658) return 12.00;
  // Southeast — FL/GA/NC/SC/TN/AL (270-399)
  if (prefix >= 270 && prefix <= 399) return 13.00;
  // Hawaii (967-968)
  if (prefix >= 967 && prefix <= 968) return 18.00;
  // Alaska (995-999)
  if (prefix >= 995 && prefix <= 999) return 18.00;
  return SHIP_DEFAULT;
};

// Shipping for an order after its discount.
// Pickup and Irvine are free. Delivery is free at FREE_SHIP or more; below that it is `shipRate` when given
// (the order's regional rate, for edit previews), else the ZIP's rate. A rate that is negative or not a finite number is ignored. A ZIP shorter than 3 characters is
// not known yet: shipping 0 and shipKnown false, so the total leaves shipping out (as the v9 cart shows it).
export const shippingFor = (deliveryMethod, zip, afterDiscount, shipRate = null) => {
  if (deliveryMethod !== "delivery") return { shipping: 0, shipKnown: true };
  if (Math.round(afterDiscount * 100) >= FREE_SHIP * 100) return { shipping: 0, shipKnown: true };
  if (typeof shipRate === "number" && Number.isFinite(shipRate) && shipRate >= 0) return { shipping: shipRate, shipKnown: true };
  if (!zip || String(zip).length < 3) return { shipping: 0, shipKnown: false };
  return { shipping: getShipCost(String(zip)), shipKnown: true };
};
