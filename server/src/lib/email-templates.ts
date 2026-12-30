// Branded HTML email templates for every Revanta email scenario.
// Layout is inspired by clean consumer email: centered logo lockup, illustrated banner,
// large centered heading, short body, one pill button, help line and footer links.
// Colors follow the Revanta light theme (olive accent, warm cream page, soft sage).

const ACCENT = '#3e5535'
const ACCENT_INK = '#ffffff'
const ACCENT_SOFT = '#e1ead6'
const PAGE = '#eeeee7'
const CARD = '#ffffff'
const FG = '#252a23'
const MUTED = '#52594e'
const LINE = '#e2e5da'
const SOFT = '#f6f7f1'
const URGENT = '#af3844'
const GOLD = '#a67c1a'
const SUPPORT = 'support@revanta.example'

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

type Tone = 'sage' | 'urgent' | 'gold'
const tones: Record<Tone, { bg: string; dot: string; soft: string }> = {
  sage: { bg: ACCENT_SOFT, dot: ACCENT, soft: '#c7d7b6' },
  urgent: { bg: '#f6e3e1', dot: URGENT, soft: '#ebc0bc' },
  gold: { bg: '#f5ecd6', dot: GOLD, soft: '#e4d09b' },
}

/** Rounded illustration banner with simple shapes, drawn with tables and inline CSS. */
function hero(glyph: string, tone: Tone): string {
  const t = tones[tone]
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 4px;">
    <tr><td align="center" style="background:${t.bg};border-radius:24px;padding:26px 16px;">
      <table role="presentation" cellpadding="0" cellspacing="0" align="center">
        <tr>
          <td valign="middle" align="center" style="width:66px;height:66px;border-radius:33px;background:${t.dot};color:${ACCENT_INK};font-size:28px;line-height:66px;text-align:center;font-family:Arial,Helvetica,sans-serif;">${glyph}</td>
          <td width="16"></td>
          <td valign="middle"><div style="width:34px;height:34px;border-radius:17px;background:${t.soft};margin-bottom:28px;font-size:0;line-height:0;">&nbsp;</div></td>
          <td width="10"></td>
          <td valign="middle"><div style="width:16px;height:16px;border-radius:8px;background:${t.dot};opacity:.5;margin-top:30px;font-size:0;line-height:0;">&nbsp;</div></td>
        </tr>
      </table>
    </td></tr>
  </table>`
}

function logoRow(appUrl: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px;">
    <tr><td align="center">
      <a href="${escapeHtml(appUrl)}" style="text-decoration:none;display:inline-block;">
        <table role="presentation" cellpadding="0" cellspacing="0" align="center">
          <tr>
            <td valign="middle" style="padding-right:9px;"><div style="width:32px;height:32px;border-radius:16px;background:${ACCENT};color:${ACCENT_INK};font-size:15px;line-height:32px;text-align:center;font-family:Arial,Helvetica,sans-serif;">&#9733;</div></td>
            <td valign="middle" style="font-size:22px;font-weight:700;letter-spacing:-0.4px;color:${FG};font-family:Arial,Helvetica,sans-serif;">Revanta</td>
          </tr>
        </table>
      </a>
    </td></tr>
  </table>`
}

function layout(opts: { appUrl: string; preheader: string; title: string; heroGlyph?: string; tone?: Tone; body: string; cta?: { label: string; href: string } }): string {
  const cta = opts.cta
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0 0;">
        <tr><td align="center">
          <a href="${escapeHtml(opts.cta.href)}" style="display:inline-block;background:${ACCENT};color:${ACCENT_INK};font-family:Arial,Helvetica,sans-serif;font-weight:700;font-size:15px;line-height:1;text-decoration:none;padding:16px 32px;border-radius:999px;">${escapeHtml(opts.cta.label)}</a>
        </td></tr>
      </table>`
    : ''
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(opts.title)}</title>
</head>
<body style="margin:0;padding:0;background:${PAGE};font-family:Inter,ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:${FG};">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(opts.preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAGE};padding:28px 14px;">
  <tr><td align="center">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;">
      <tr><td style="background:${CARD};border:1px solid ${LINE};border-radius:24px;padding:30px 28px;">
        ${logoRow(opts.appUrl)}
        ${hero(opts.heroGlyph ?? '&#9733;', opts.tone ?? 'sage')}
        <h1 style="margin:26px 0 14px;font-size:27px;line-height:1.22;font-weight:700;letter-spacing:-0.6px;color:${FG};text-align:center;">${escapeHtml(opts.title)}</h1>
        ${opts.body}
        ${cta}
      </td></tr>
      <tr><td align="center" style="padding:22px 10px 0;font-size:13px;line-height:1.65;color:${MUTED};">
        <p style="margin:0 0 6px;">If you have any questions, contact us at <a href="mailto:${SUPPORT}" style="color:${ACCENT};font-weight:600;text-decoration:none;">${SUPPORT}</a>.</p>
        <p style="margin:0 0 16px;font-size:12px;color:${MUTED};">You received this email because you are part of a Revanta workspace. If you did not expect it, you can ignore it.</p>
        <div style="height:1px;line-height:1px;font-size:0;background:${LINE};width:210px;margin:0 auto 14px;">&nbsp;</div>
        <p style="margin:0;font-size:12px;color:${MUTED};">
          <a href="${escapeHtml(opts.appUrl)}/dashboard" style="color:${MUTED};text-decoration:none;">Open Revanta</a>
          <span style="color:#b9beb0;">&nbsp;&middot;&nbsp;</span>
          <a href="${escapeHtml(opts.appUrl)}/settings" style="color:${MUTED};text-decoration:none;">Settings</a>
          <span style="color:#b9beb0;">&nbsp;&middot;&nbsp;</span>
          <a href="${escapeHtml(opts.appUrl)}/help" style="color:${MUTED};text-decoration:none;">Help</a>
        </p>
        <p style="margin:10px 0 0;font-size:11px;color:#8b9184;">Revanta &middot; Guest feedback, read and resolved.</p>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`
}

function para(text: string, opts: { small?: boolean } = {}): string {
  return `<p style="margin:0 0 12px;font-size:${opts.small ? '13px' : '15px'};line-height:1.65;color:${MUTED};text-align:center;">${text}</p>`
}

function panel(rows: { label: string; value: string; mono?: boolean }[]): string {
  const body = rows.map((row, index) => {
    const border = index < rows.length - 1 ? `border-bottom:1px solid ${LINE};` : ''
    const valueStyle = `${row.mono ? 'font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:0.4px;' : ''}${border}`
    return `<tr>
      <td style="padding:11px 0;font-size:13px;color:${MUTED};${border}">${escapeHtml(row.label)}</td>
      <td align="right" style="padding:11px 0;font-size:14px;font-weight:600;color:${FG};${valueStyle}">${escapeHtml(row.value)}</td>
    </tr>`
  }).join('')
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0 18px;background:${SOFT};border:1px solid ${LINE};border-radius:16px;">
    <tr><td style="padding:6px 18px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${body}</table>
    </td></tr>
  </table>`
}

function ratingPanel(rating: number, reference: string): string {
  const filled = '&#9733;'.repeat(rating)
  const empty = '&#9734;'.repeat(Math.max(0, 5 - rating))
  const color = rating <= 3 ? URGENT : GOLD
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0 18px;background:${SOFT};border:1px solid ${LINE};border-radius:16px;">
    <tr><td align="center" style="padding:20px 16px;">
      <div style="font-size:26px;line-height:1;letter-spacing:4px;color:${color};">${filled}${empty}</div>
      <div style="margin-top:10px;font-size:12px;letter-spacing:0.4px;color:${MUTED};">Reference <strong style="color:${FG};">${escapeHtml(reference)}</strong></div>
    </td></tr>
  </table>`
}

export type PasswordResetInput = { name: string; resetLink?: string; temporaryPassword?: string; appUrl: string }
export function passwordResetEmail(input: PasswordResetInput): { subject: string; text: string; html: string } {
  const subject = 'Reset your Revanta password'
  const greeting = `Hello ${input.name},`
  let text = ''
  let body = para(`Hello ${escapeHtml(input.name)},`)
  if (input.resetLink) {
    text = `${greeting}\n\nReset your Revanta password with this link:\n${input.resetLink}\n\nIf you did not request this, you can ignore this email.`
    body += para('We received a request to reset your Revanta password. Click the button below to choose a new one. The link expires shortly.')
    body += `<p style="margin:4px 0 18px;font-size:12px;line-height:1.6;color:${MUTED};text-align:center;word-break:break-all;">${escapeHtml(input.resetLink)}</p>`
  } else if (input.temporaryPassword) {
    text = `${greeting}\n\nYour temporary Revanta password is: ${input.temporaryPassword}\nSign in and replace it to continue.`
    body += para('We received a request to reset your password. Use this temporary password to sign in:')
    body += panel([{ label: 'Temporary password', value: input.temporaryPassword, mono: true }])
    body += para('You will choose a new password when you sign in.')
  } else {
    text = `${greeting}\n\nWe could not generate a reset link. Contact Revanta support.`
    body += para('We could not generate a reset link. Contact Revanta support.')
  }
  const html = layout({
    appUrl: input.appUrl,
    preheader: 'Reset your Revanta password.',
    title: input.resetLink ? 'Reset your password' : 'Password reset requested',
    heroGlyph: '&#9733;',
    tone: 'sage',
    body,
    cta: input.resetLink ? { label: 'Reset my password', href: input.resetLink } : { label: 'Sign in to Revanta', href: `${input.appUrl}/login` },
  })
  return { subject, text, html }
}

export type TeamInviteInput = { name: string; hotelName: string; role: string; email: string; temporaryPassword: string; appUrl: string; inviterName: string }
export function teamInviteEmail(input: TeamInviteInput): { subject: string; text: string; html: string } {
  const subject = `You're invited to ${input.hotelName} on Revanta`
  const text = `Hello ${input.name},\n\n${input.inviterName} added you to ${input.hotelName} on Revanta as ${input.role}.\n\nSign in at ${input.appUrl}/login with:\nEmail: ${input.email}\nTemporary password: ${input.temporaryPassword}\n\nYou must replace the temporary password at first sign-in.`
  const body = para(`Hello ${escapeHtml(input.name)},`)
    + para(`${escapeHtml(input.inviterName)} added you to <strong style="color:${FG};">${escapeHtml(input.hotelName)}</strong> on Revanta as <strong style="color:${FG};">${escapeHtml(input.role)}</strong>.`)
    + panel([{ label: 'Email', value: input.email }, { label: 'Temporary password', value: input.temporaryPassword, mono: true }])
    + para('Sign in with the temporary password. You will choose your own password at first sign-in.')
  const html = layout({
    appUrl: input.appUrl,
    preheader: `You are invited to ${input.hotelName} on Revanta.`,
    title: 'You are invited',
    heroGlyph: '&#9733;',
    tone: 'sage',
    body,
    cta: { label: 'Accept invitation', href: `${input.appUrl}/login` },
  })
  return { subject, text, html }
}

export type TempPasswordResetInput = { name: string; hotelName: string; email: string; temporaryPassword: string; appUrl: string }
export function tempPasswordResetEmail(input: TempPasswordResetInput): { subject: string; text: string; html: string } {
  const subject = `Your Revanta temporary password for ${input.hotelName}`
  const text = `Hello ${input.name},\n\nYour temporary password was reset.\nEmail: ${input.email}\nTemporary password: ${input.temporaryPassword}\n\nSign in at ${input.appUrl}/login and replace it.`
  const body = para(`Hello ${escapeHtml(input.name)},`)
    + para('Your temporary password was reset. Use the details below to sign in:')
    + panel([{ label: 'Email', value: input.email }, { label: 'Temporary password', value: input.temporaryPassword, mono: true }])
    + para('You will choose a new password when you sign in.')
  const html = layout({
    appUrl: input.appUrl,
    preheader: 'Your temporary password was reset.',
    title: 'Your new temporary password',
    heroGlyph: '&#9733;',
    tone: 'sage',
    body,
    cta: { label: 'Sign in to Revanta', href: `${input.appUrl}/login` },
  })
  return { subject, text, html }
}

export type LowRatingAlertInput = { staffName: string; rating: number; spotName: string; zoneName: string; reference: string; hotelName: string; appUrl: string }
export function lowRatingAlertEmail(input: LowRatingAlertInput): { subject: string; text: string; html: string } {
  const title = `Low rating: ${input.rating} ${input.rating === 1 ? 'star' : 'stars'}`
  const subject = `${title} - ${input.hotelName}`
  const text = `Hello ${input.staffName},\n\nA guest left a ${input.rating}-star review at ${input.spotName} (${input.zoneName}).\nReference: ${input.reference}\n\nOpen Revanta to read it and resolve it. Do not reply to this email with guest details.`
  const body = para(`Hello ${escapeHtml(input.staffName)},`)
    + para(`A guest left a review at <strong style="color:${FG};">${escapeHtml(input.spotName)}</strong> (${escapeHtml(input.zoneName)}).`)
    + ratingPanel(input.rating, input.reference)
    + para('Open Revanta to read it and resolve it. Do not reply to this email with guest details.', { small: true })
  const html = layout({
    appUrl: input.appUrl,
    preheader: `A guest left a ${input.rating}-star review at ${input.spotName}.`,
    title,
    heroGlyph: '!',
    tone: 'urgent',
    body,
    cta: { label: 'Open Revanta', href: `${input.appUrl}/dashboard` },
  })
  return { subject, text, html }
}

export type PaymentReceiptInput = { name: string; hotelName: string; amount: string; currency: string; invoiceNumber: string; paidUntil: string; appUrl: string }
export function paymentReceiptEmail(input: PaymentReceiptInput): { subject: string; text: string; html: string } {
  const subject = `Payment received - ${input.hotelName}`
  const text = `Hello ${input.name},\n\nWe received your payment of ${input.currency} ${input.amount} (invoice ${input.invoiceNumber}).\nYour workspace is Active until ${input.paidUntil}.\n\nThank you for using Revanta.`
  const body = para(`Hello ${escapeHtml(input.name)},`)
    + para(`We received your payment for <strong style="color:${FG};">${escapeHtml(input.hotelName)}</strong>. Thank you for using Revanta.`)
    + panel([
      { label: 'Amount', value: `${input.currency} ${input.amount}` },
      { label: 'Invoice', value: input.invoiceNumber },
      { label: 'Active until', value: input.paidUntil },
    ])
    + para('Your workspace is active. Guests can keep sending feedback.', { small: true })
  const html = layout({
    appUrl: input.appUrl,
    preheader: `Payment received for ${input.hotelName}.`,
    title: 'Payment received',
    heroGlyph: '&#10003;',
    tone: 'sage',
    body,
    cta: { label: 'Open billing', href: `${input.appUrl}/settings` },
  })
  return { subject, text, html }
}

export type ReminderEmailInput = { hotelName: string; subject: string; body: string; appUrl: string }
export function reminderEmail(input: ReminderEmailInput): { subject: string; text: string; html: string } {
  const text = input.body
  const body = para(escapeHtml(input.body))
  const html = layout({
    appUrl: input.appUrl,
    preheader: input.subject,
    title: input.subject,
    heroGlyph: '!',
    tone: 'gold',
    body,
    cta: { label: 'Open billing', href: `${input.appUrl}/settings` },
  })
  return { subject: input.subject, text, html }
}

export type NewReviewAlertInput = { staffName: string; rating: number; spotName: string; zoneName: string; reference: string; hotelName: string; appUrl: string }
export function newReviewAlertEmail(input: NewReviewAlertInput): { subject: string; text: string; html: string } {
  const subject = `New review received - ${input.hotelName}`
  const text = `Hello ${input.staffName},\n\nA guest left a ${input.rating}-star review at ${input.spotName} (${input.zoneName}).\nReference: ${input.reference}\n\nOpen Revanta to read it.`
  const body = para(`Hello ${escapeHtml(input.staffName)},`)
    + para(`A guest left a review at <strong style="color:${FG};">${escapeHtml(input.spotName)}</strong> (${escapeHtml(input.zoneName)}).`)
    + ratingPanel(input.rating, input.reference)
    + para('Open Revanta to read it.', { small: true })
  const html = layout({
    appUrl: input.appUrl,
    preheader: `A new ${input.rating}-star review at ${input.spotName}.`,
    title: 'New review received',
    heroGlyph: '&#9733;',
    tone: 'sage',
    body,
    cta: { label: 'Open Revanta', href: `${input.appUrl}/dashboard` },
  })
  return { subject, text, html }
}
