# Unverified inputs

Everything here is seeded as `quality: "unverified"` (or labelled "illustrative"), shows a visible flag in the UI, and stays that way until the team approves a change. Each row lists the exact source and figure. Changes the team approved are under "Resolved".

| Item | Value in app | Status | Source and notes |
|---|---|---|---|
| Metro (`metro_india`) | 0.024 kg CO2e/passenger-km | sourced but boundary differs; team chose to keep it flagged (2026-10-28) | OECD/ITF 2023 Indian LCA, p.32: 24 gCO2e/pkm (BEV metro, Intended Policy Scenario, 6,000 phpdt). Life-cycle incl. construction, unlike our operation-only factors. A better match would be operational kWh per pkm × CEA grid factor, but no sourced kWh/pkm was found. https://www.oecd.org/content/dam/oecd/en/publications/reports/2023/08/life-cycle-assessment-of-passenger-transport_9e2ebe5e/2d11e416-en.pdf |
| Waste (`waste_household_landfill`) | 0.497 kg CO2e/kg | sourced but UK; team chose to keep it flagged (2026-10-28) | UK DESNZ 2025 condensed set, Waste disposal, Refuse / household residual waste / landfill = 497.24244 kg CO2e per tonne. No Indian national factor found. https://assets.publishing.service.gov.uk/media/6846a4e6d25e6f6afd4c0180/ghg-conversion-factors-2025-condensed-set.xlsx |
| Uncertainty bands | measured 5%, entered 10%, assumed 30%; official 5%, derived 15%, unverified 40% | illustrative placeholders | none |
| Appliance wattages (`appliances.json`) | fan 75 W, fluorescent tube 40 W, LED tube 20 W, 1.5-ton split AC 1500 W, desktop PC 100 W, projector 250 W, IoT bench 60 W, server rack 2000 W, water cooler 500 W, commercial fridge 400 W | placeholders; every load shows "assumed" + "unverified W" | Not sourced. Can be overridden with a measured wattage. |
| Duty cycles | AC 0.7, water cooler 0.5, commercial fridge 0.4 | placeholders | Not sourced. |
| Sample campus calendars | academic 220 days, hostel 300, all-year 365 | sample inputs | Team should set real term calendars. |
| ₹ per kWh tariff | ₹8/kWh default, user-editable | placeholder (`actions.json`) | Users type their own from the bill. Not sourced. |
| LPG ₹ per kg | ₹60/kg default, user-editable | placeholder | Not sourced. |
| Action savings % | AC 24 °C 10%, LED 8%, standby 3% of kWh; pressure cooker 15% of LPG; compost 50%, recycling 20% of waste | placeholders | Not sourced. Mode-switch actions (cab→metro/bus, bike→bus, share cab, cycle) use only the factor table. |
| Action capex / lifetime | bicycle ₹8,000 / 5 yr; LED kit ₹1,500 / 5 yr; compost bin ₹1,200 / 3 yr | placeholders | Not sourced. |
| Campus tariff | ₹9/kWh default, editable on /campus/plan | placeholder (`campus_actions.json`) | Not sourced. |
| Campus actions | AC cap 6 h; fans −20%; PC on-time −25%; hostel fan timers −15% (₹36,000); LED retrofit ₹60,000; server consolidation ₹1,50,000; lifetimes 5 yr | placeholders | Not sourced. |
| Reconciliation threshold | 15% | a default, labelled so in the UI | Default only. |
| Sample electricity bills | 12 monthly kWh values | SAMPLE inputs, marked measured | Made up for the demo. |
| Bill-scan plausibility ranges | 1–5,000 kWh; 20–70 billing days; ₹2–20 per kWh; confidence below 0.8 asks the user | placeholders (`app/ai/bill_scan.py`) | Not sourced. |
| Anomaly thresholds | ±25% vs same month last year; robust z 3.5 | defaults | Not sourced. |
| IoT part wattages (`app/ai/iot.json`) | Uno 0.25 W, ESP32 0.5 W, Pi 4 4 W, sensors 0.2 W, servo 1.5 W, LCD 0.2 W, soldering 40 W, bench PSU 10 W, laptop 45 W, 3D printer 120 W | placeholders | Not sourced. |
| Office actions (`org_actions.json`) | AC timers −12%, LED −6% (₹1,20,000 / 5 yr), equipment off-hours −5% of kWh; waste segregation −30% | placeholders | Not sourced. |
| Sample organisation (`sample_org.json`) | 24 months of kWh, generator and fleet diesel, fleet km, waste, business cab km; commute shares, distances, occupancy (1.2, 1.3) and working days (22, 21) | SAMPLE inputs; commute marked assumed | Made up for the demo. |
| EcoPoints rules and garden stages (`habits.json`) | 10 / target, +5 all done, +2 per streak day (max 5 days); stages at 0, 30, 100, 250, 500, 900 points | app rules, not emissions numbers | Design choice for motivation. |
| Short-leg threshold for "walk or cycle" suggestions | 3 km | placeholder | Not sourced. |
| Sample routes and journeys (`sample_routes.json`) | 4 routes, distances, weekdays, 4 journey log entries, 5 days of targets | SAMPLE inputs | Made up for the demo, matching sample_personal.json. |
| Sample transport (`sample_transport.json`) | campus: 3 routes (buses, km, trips, riders, seats, a 1,980 L fuel log, 3.8 km/L, 1.1 kWh/km), commute 2,400 people with mode shares and km; org: 1 contracted shuttle at 4.0 km/L | SAMPLE inputs | Made up for the demo. Fuel economy and kWh/km are user inputs in the app, not factors. |
| Sample buildings | room → building names | SAMPLE labels | Made up. |
| PNG (`fuel_png`) | 1.9 kg CO2/SCM | unverified (our derivation) | CSIR-IIP PNG sample: 2.756 kg CO2/kg × 0.690 kg/m3; source not opened by us. IPCC 2006 natural-gas default gives 2.693 kg CO2/kg (≈ 1.86/SCM at the same density). |
| Lab equipment (`lab_equipment.json`) | watts and duty shares for CS, mechanical, architecture, design and chemistry labs; AC COP 3.0 | placeholders | Not sourced; measure with a plug meter. |
| Demo portal bills (`portal_demo.json`) | 3 electricity, 2 LPG, 2 PNG bills | SIMULATED | Made up and labelled; no real portal is connected. |
| Gas import checks | LPG 1–50 kg per refill; PNG 1–500 SCM per bill | placeholders | Plausibility questions only. |
| Campus heatmap windows | teaching rooms from 09:00 on weekdays, hostel from 18:00, all-year loads all day | assumed schedule | Replace with meter data. |
| Default campus goal | 10% below the prediction | default | An administrator sets the real goal. |
| Burner rates (`home_defaults.json`) | LPG 0.16 kg/h, PNG 0.21 SCM/h | placeholders until calibrated | Replaced by your own rate from two refills. |
| Waste per person | 0.4 kg/person/day; composting halves it; less/usual/more = ×0.5/1/1.5 | placeholders | Weigh a week's bin to replace. |
| Home appliance presets | AC 1,500 W (0.7 duty), fan 75 W, fridge 150 W (0.4), lights 60 W, laptop 60 W, geyser 2,000 W, TV 100 W, washer 500 W, iron 1,000 W (0.5), microwave 1,200 W | placeholders | Calibrated by your bill. |
| Bill cross-check rule | at least half of claimed kWh must show; claims under 3% ignored; calibration needs 7 check-in days | app rules | Not emissions numbers. |
| Sample home routine and check-ins | 12 days (17–28 Oct 2026) | SAMPLE | Made up for the demo. |
| Cooling base temperature | 22 °C for cooling degree-days | placeholder | Comfort base for Indian homes; not sourced. |
| Bill-confirmed bonus | +2 EcoPoints per confirmed target | app rule | Not an emissions number. |
| Solar | not yet used | | |

## Resolved (team-approved 2026-10-28)

- **Grid FY 2024-25 = 0.710 kg CO2/kWh, official.** CEA v22 (Aug 2026) Annexure I: 1,235.96 Mt / 1,740.54 BU. Shipped as `grid_india_fy2024_25`.
- **LPG = 2.985 kg CO2/kg, derived** (was 2.98, unverified). IPCC 2006 Vol 2 Ch 1, Table 1.4 63,100 kg CO2/TJ × Table 1.2 47.3 TJ/Gg = 2,984,630 kg/Gg. IPCC global defaults, not India-specific. https://www.ipcc-nggip.iges.or.jp/public/2006gl/pdf/2_Volume2/V2_1_Ch1_Introduction.pdf

## Other things checked

- CEA v22 Table S confirms 0.675 for FY 2025-26 (Annexure I prints 1,189.29 Mt for that year, Table 3 prints 1,189.04 Mt; both give 0.675).
- Metro sources not used: UNEP-CCC 2014 Delhi Metro case study (~61 g CO2e/pkm using an old 0.943 kg/kWh grid factor), DMRC press claims (no method given).
