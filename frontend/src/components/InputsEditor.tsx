import type { Factor, PersonalInputs, Provenance, TripInput } from "../types";

const MODES: { mode: string; label: string; prefix: string }[] = [
  { mode: "two_wheeler", label: "Two-wheeler", prefix: "twowheeler_" },
  { mode: "car", label: "Own car", prefix: "car_" },
  { mode: "cab", label: "Cab", prefix: "car_" },
  { mode: "auto", label: "Auto-rickshaw", prefix: "auto_" },
  { mode: "bus", label: "City bus", prefix: "bus_" },
  { mode: "metro", label: "Metro", prefix: "metro_" },
];

const field = "w-full rounded-md border border-line bg-ink px-3 py-2 text-sm focus:border-accent focus:outline-none";
const lbl = "block text-xs text-muted mb-1";

function Num({ label, value, onChange, step = 1, suffix }: {
  label: string; value: number | null; onChange: (v: number | null) => void; step?: number; suffix?: string;
}) {
  return (
    <label className="block">
      <span className={lbl}>{label}{suffix ? ` (${suffix})` : ""}</span>
      <input type="number" inputMode="decimal" min={0} step={step} className={field}
        value={value ?? ""} onChange={(e) => onChange(e.target.value === "" ? null : Math.max(0, Number(e.target.value)))} />
    </label>
  );
}

function ProvSelect({ value, onChange }: { value: Provenance; onChange: (p: Provenance) => void }) {
  return (
    <label className="block">
      <span className={lbl}>Where is this number from?</span>
      <select className={field} value={value} onChange={(e) => onChange(e.target.value as Provenance)}>
        <option value="measured">Measured (meter or bill)</option>
        <option value="entered">My own estimate</option>
        <option value="assumed">A rough default</option>
      </select>
    </label>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <fieldset className="border-t border-line pt-5">
      <legend className="font-serif text-lg">{title}</legend>
      {hint && <p className="mb-3 text-xs text-muted">{hint}</p>}
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

export function InputsEditor({ inputs, factors, onChange }: {
  inputs: PersonalInputs; factors: Factor[]; onChange: (next: PersonalInputs) => void;
}) {
  const set = (patch: Partial<PersonalInputs>) => onChange({ ...inputs, ...patch });
  const elec = inputs.electricity ?? { kwh: 0, provenance: "entered" as Provenance, bill_amount_inr: null, green_tariff: false };
  const waste = inputs.waste ?? { kg: 0, factor_id: "waste_household_landfill", provenance: "assumed" as Provenance };
  const fuelFactors = factors.filter((f) => f.category === "fuel");

  const setTrip = (i: number, patch: Partial<TripInput>) =>
    set({ trips: inputs.trips.map((t, j) => (j === i ? { ...t, ...patch } : t)) });

  const addTrip = () => set({
    trips: [...inputs.trips, {
      id: `trip_${Date.now()}`, label: "New trip", mode: "bus", factor_id: "bus_intracity",
      one_way_km: 5, days_per_week: 5, occupancy: 1, round_trip: true, provenance: "entered",
    }],
  });

  return (
    <div className="space-y-8">
      <Section title="Electricity" hint="Units (kWh) for the month, from your bill if you have it.">
        <Num label="Electricity used" suffix="kWh / month" value={elec.kwh}
          onChange={(v) => set({ electricity: { ...elec, kwh: v ?? 0 } })} />
        <ProvSelect value={elec.provenance} onChange={(p) => set({ electricity: { ...elec, provenance: p } })} />
        <Num label="Bill amount, optional" suffix="₹" value={elec.bill_amount_inr}
          onChange={(v) => set({ electricity: { ...elec, bill_amount_inr: v } })} />
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" checked={elec.green_tariff} className="accent-[var(--color-accent)]"
            onChange={(e) => set({ electricity: { ...elec, green_tariff: e.target.checked } })} />
          On a green tariff (counts as zero)
        </label>
      </Section>

      <fieldset className="border-t border-line pt-5">
        <legend className="font-serif text-lg">Regular trips</legend>
        <p className="mb-3 text-xs text-muted">One-way distance; we count the return leg. Occupancy is people sharing the vehicle, including you.</p>
        <div className="space-y-4">
          {inputs.trips.map((t, i) => {
            const mode = MODES.find((m) => m.mode === t.mode) ?? MODES[0];
            const options = factors.filter((f) => f.id.startsWith(mode.prefix));
            const perVehicle = options.find((f) => f.id === t.factor_id)?.unit.includes("vehicle-km");
            return (
              <div key={t.id} className="rounded-lg border border-line p-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className={lbl}>Name</span>
                    <input className={field} value={t.label} onChange={(e) => setTrip(i, { label: e.target.value })} />
                  </label>
                  <label className="block">
                    <span className={lbl}>Mode</span>
                    <select className={field} value={t.mode} onChange={(e) => {
                      const m = MODES.find((x) => x.mode === e.target.value)!;
                      const first = factors.find((f) => f.id.startsWith(m.prefix));
                      setTrip(i, { mode: m.mode, factor_id: first?.id ?? "" });
                    }}>
                      {MODES.map((m) => <option key={m.mode} value={m.mode}>{m.label}</option>)}
                    </select>
                  </label>
                  {options.length > 1 && (
                    <label className="block sm:col-span-2">
                      <span className={lbl}>Vehicle type</span>
                      <select className={field} value={t.factor_id} onChange={(e) => setTrip(i, { factor_id: e.target.value })}>
                        {options.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                      </select>
                    </label>
                  )}
                  <Num label="One-way distance" suffix="km" step={0.5} value={t.one_way_km} onChange={(v) => setTrip(i, { one_way_km: v ?? 0 })} />
                  <Num label="Days per week" step={0.5} value={t.days_per_week} onChange={(v) => setTrip(i, { days_per_week: Math.min(v ?? 0, 7) })} />
                  {perVehicle && (
                    <Num label="People sharing" value={t.occupancy} onChange={(v) => setTrip(i, { occupancy: Math.max(v ?? 1, 1) })} />
                  )}
                  <ProvSelect value={t.provenance} onChange={(p) => setTrip(i, { provenance: p })} />
                </div>
                <button className="mt-3 text-xs text-muted underline hover:text-text"
                  onClick={() => set({ trips: inputs.trips.filter((_, j) => j !== i) })}>Remove trip</button>
              </div>
            );
          })}
          <button onClick={addTrip} className="rounded-md border border-line px-3 py-2 text-sm hover:border-accent">+ Add a trip</button>
        </div>
      </fieldset>

      <fieldset className="border-t border-line pt-5">
        <legend className="font-serif text-lg">Cooking gas and fuel</legend>
        <p className="mb-3 text-xs text-muted">Your share for the month. LPG in kg (the cylinder label shows its net weight); petrol and diesel in litres.</p>
        <div className="space-y-3">
          {inputs.fuels.map((fu, i) => {
            const f = fuelFactors.find((x) => x.id === fu.factor_id);
            return (
              <div key={fu.id} className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-3">
                <label className="block">
                  <span className={lbl}>Fuel</span>
                  <select className={field} value={fu.factor_id} onChange={(e) =>
                    set({ fuels: inputs.fuels.map((x, j) => (j === i ? { ...x, factor_id: e.target.value } : x)) })}>
                    {fuelFactors.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                  </select>
                </label>
                <Num label="Amount" suffix={f?.unit.split("/")[1]} step={0.1} value={fu.quantity}
                  onChange={(v) => set({ fuels: inputs.fuels.map((x, j) => (j === i ? { ...x, quantity: v ?? 0 } : x)) })} />
                <ProvSelect value={fu.provenance}
                  onChange={(p) => set({ fuels: inputs.fuels.map((x, j) => (j === i ? { ...x, provenance: p } : x)) })} />
              </div>
            );
          })}
          <button className="rounded-md border border-line px-3 py-2 text-sm hover:border-accent"
            onClick={() => set({ fuels: [...inputs.fuels, { id: `fuel_${Date.now()}`, factor_id: "fuel_lpg", quantity: 0, provenance: "entered" }] })}>
            + Add a fuel
          </button>
        </div>
      </fieldset>

      <Section title="Waste" hint="Household rubbish sent to landfill, your share per month.">
        <Num label="Waste" suffix="kg / month" step={0.5} value={waste.kg} onChange={(v) => set({ waste: { ...waste, kg: v ?? 0 } })} />
        <ProvSelect value={waste.provenance} onChange={(p) => set({ waste: { ...waste, provenance: p } })} />
      </Section>
    </div>
  );
}
