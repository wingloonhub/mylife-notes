// ============================================================
//  Who is asking — proving it, rather than being told
// ============================================================
//  An email in a request body is a claim. These endpoints are open to the
//  internet, and the address is on every commit in both repos, so "the
//  email matches one of mine" would let anybody read the calendar.
//
//  A Firebase ID token is different: MyTrip's browser holds one that Google
//  signed, and Google will say whether it is real and whose it is. So MyTrip
//  sends the token, and this asks Google.
//
//  The lookup is made against MyTrip's own Firebase project, which is what
//  binds the answer to MyTrip: a token minted anywhere else is refused by
//  the API key, not by us.
//
//  Vercel environment variable:
//    MYTRIP_API_KEY  MyTrip's Firebase web apiKey. Public by design — it is
//                    in MyTrip's browser bundle — and it is not a password:
//                    it only says which project a token must belong to.
// ============================================================

/**
 * The verified email behind a MyTrip sign-in.
 * Throws if the token is missing, expired, forged, or from another project.
 */
async function verifiedEmail(idToken) {
  const apiKey = process.env.MYTRIP_API_KEY;
  if (!apiKey) throw new Error('This site is not set up to accept MyTrip sign-ins yet (MYTRIP_API_KEY).');
  if (!idToken || typeof idToken !== 'string') throw new Error('No sign-in to check.');

  let r;
  try {
    r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + apiKey, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken })
    });
  } catch (e) {
    throw new Error('Could not reach Google to check that sign-in.');
  }

  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    // INVALID_ID_TOKEN covers expired, malformed and another project's.
    const why = (j.error && j.error.message) || 'INVALID_ID_TOKEN';
    throw new Error(/EXPIRED/i.test(why) ? 'That sign-in has expired — open MyTrip again.' : 'That sign-in could not be verified.');
  }

  const u = (j.users || [])[0];
  const email = String((u && u.email) || '').trim().toLowerCase();
  if (!email) throw new Error('That sign-in has no email address on it.');

  // Anyone can sign up to MyTrip with any address nobody has used there yet
  // — approval gates its screens, not the minting of tokens. So an
  // unverified address proves somebody typed it, which is not the same as
  // owning it. Without this, a stranger could register an address that is
  // in MLN_USERS but has never signed in to MyTrip, and walk in.
  if (u.emailVerified !== true) {
    throw new Error('That email address has not been confirmed. Open the verification link MyTrip sent you.');
  }
  if (u.disabled === true) throw new Error('That account is disabled.');
  return email;
}

module.exports = { verifiedEmail };
