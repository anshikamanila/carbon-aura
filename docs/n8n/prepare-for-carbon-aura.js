// n8n Code node "Prepare for Carbon Aura" (Mode: Run Once for All Items), placed after the Gemini "HTTP Request" node.
// Turns Gemini's reply into the fields Carbon Aura expects and adds the Gmail message id (used to skip duplicates).
// Bills where Gemini found neither units nor an end date are skipped.
// It never fills in a missing value: anything Gemini could not read stays null and the user is asked in Carbon Aura.
const gmail = $('Gmail Trigger').all();
const out = [];

for (let i = 0; i < $input.all().length; i++) {
  const reply = $input.all()[i].json;
  const text = reply?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  let fields = {};
  try {
    const cleaned = text.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    fields = JSON.parse(cleaned.slice(start, end + 1));
  } catch (e) {
    fields = {};
  }
  // Nothing usable (no units and no end date): skip it; there is nothing for Carbon Aura to review.
  if (fields.consumption_kwh == null && fields.billing_period_end == null) continue;
  out.push({
    json: {
      provider: fields.provider ?? null,
      billing_period_start: fields.billing_period_start ?? null,
      billing_period_end: fields.billing_period_end ?? null,
      consumption_kwh: fields.consumption_kwh ?? null,
      bill_amount: fields.bill_amount ?? null,
      source: 'n8n-gmail',
      source_ref: String(gmail[i]?.json?.id ?? ''),
    },
    pairedItem: { item: i },
  });
}

return out;
