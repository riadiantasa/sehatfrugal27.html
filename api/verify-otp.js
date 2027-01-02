import crypto from 'crypto';

export default function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const email = String(req.body?.email || '').trim().toLowerCase();
  const otp = String(req.body?.otp || '').trim();
  const expiresAt = Number(req.body?.expiresAt || 0);
  const sig = String(req.body?.sig || '');

  if (!email || otp.length !== 6 || !sig) {
    return res.status(400).json({ ok: false, error: 'Data verifikasi tidak lengkap' });
  }
  if (Date.now() > expiresAt) {
    return res.status(400).json({ ok: false, error: 'Kode OTP sudah kedaluwarsa' });
  }

  const expected = crypto
    .createHmac('sha256', process.env.OTP_SECRET)
    .update(`${email}:${otp}:${expiresAt}`)
    .digest('hex');

  const valid =
    expected.length === sig.length &&
    crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig));

  if (!valid) {
    return res.status(401).json({ ok: false, error: 'Kode OTP salah' });
  }
  return res.status(200).json({ ok: true, verified: true });
}
