# Calculation method

The rules the simulator follows. Anyone should be able to reproduce its results from this document, a meter data file and the settings entered. The code in `site/js/` implements these rules.

## 1. Time

- An instant is a whole number of minutes since 1970-01-01 00:00 UTC. Nothing depends on the computer's own time zone.
- The user picks an IANA time zone, starting with the browser's. **Local time** follows that zone's clocks, including daylight saving. **Standard time** is the zone's offset without daylight saving, all year.
- Calendar months in results use local time. The typical day uses the plan's clock (section 5), so that it lines up with the rate periods.

## 2. Data flow

    NEM12 file ------------------------> NEM12 reader -> channels -> readings -> simulation
    any other CSV -> converter -> NEM12 text --^

NEM12 is the only format the simulator reads. The converter's output goes through the same reader as an uploaded file.

### Channels

The reader returns one channel for each combination of NMI, suffix and meter serial number:

    {
      id, nmi, suffix, serial,      // strings; id is unique in the file
      direction,                    // 'import', 'export', 'net' or 'other'
      days                          // Map: day number -> { minutes, values, quality }
    }

- "Import" and "export" are always from the home's point of view: import is power bought from the grid, export is power sent to it. NEM12 documents use the opposite sense.
- A day number counts days since 1970-01-01 on the file's own fixed clock. `minutes` is the interval length. `values` is a `Float64Array` of kWh, with `NaN` for an unknown reading. `quality` is a string with one letter per interval: `A` actual, `S` or `F` substituted, `E` estimated, `N` missing, and `U`, our own, where the file does not say.
- The reader also returns `offsetMinutes` (the file's clock) and `issues`, a list of `{ code, line, count, ... }`. A file that cannot be used throws an `InputError` with `code`, `line` and details. Page wording is kept separate from these codes.
- `suggestedTimes`, also returned, holds the days, hours and clock of each rate if this tool's converter stored them in the file (section 10), or null. It never changes the channels, issues or results.

## 3. NEM12 files

- The clock is UTC+10 all year, unless the user says otherwise. Files from Western Australia and the Northern Territory may use another clock, so the page asks for those zones. A file written by this tool's converter states its clock in the 100 record (section 10), which is always used without asking.
- The number of values in a 300 record comes from the interval length in its 200 record, never from the width of the row. Extra empty trailing fields are ignored, and missing optional trailing fields are allowed.
- Lengths of 5, 15 and 30 minutes are standard. **60 minutes is this tool's own extension**, for data that is only available hourly.
- Suffixes: `D`, `E`, `F` import; `A`, `B`, `C` export; `N` net (positive is import, unless the user says the opposite). Others, including reactive power, are `other` and are not used. Suffixes with the same number, such as `D1`, `E1` and `F1`, can be several measurements of one flow. Only one starts selected: the master (`E`, `B`) if present, then the average (`D`, `A`), then the check (`F`, `C`).
- Units: Wh, kWh and MWh, in any case. Other units make the channel `other`.
- Quality: `A`, `S`, `F` and `E` carry usable values. `N` was withdrawn from the standard in 2021 but appears in older files; it means unknown, whatever number is given. `V` means the quality is set by the 400 records that follow. Intervals no 400 record covers are unknown. 400 records never change values.
- Blank values are unknown. On `net` channels values may be negative. On `import` and `export` channels a negative or unreadable value is an error. Values on `other` channels are not checked.
- Under a blank or unrecognised quality letter the values are used, but whether they are estimates is unknown (`U`). Unrecognised ones are reported. 400 records after a 300 record that is not `V` are applied in the same way: they replace the quality of the intervals they cover.
- Missing 100 or 900 records, blank lines, either line ending and trailing commas are accepted. NEM13 files, and files with no 300 records, are refused with a clear message.
- If a day appears twice for one channel, the record with the latest update time is used; without update times, the later one in the file. This is reported if the values differ.
- Any malformed 200, 300 or 400 record is an error naming the first bad line and the number of bad lines. So is a value above 10,000 kWh in one interval, which is not a home and is usually a misplaced date.
- A line that is not a known record is reported. If 300 or 400 records follow it before the next 200 record, the file is refused and that line is named: it may be a damaged 200 record, and the readings after it could be credited to the wrong channel.
- 400 records that overlap are reported, and the later one is used.
- A 200 record with no 300 records is reported. So is an import, export or net channel without a single known value, because any energy it measured is left out.
- Files covering more than 20 years, or with more than 1,000 channels, are refused.

## 4. From channels to readings

The user confirms what each channel is: `import`, `export`, `net`, `net-reversed` (positive is export), `separate` or `ignore`. Import and export start from the channel's direction. If a file has several NMIs, the user picks one.

A **net** channel supplies both import and export. Each value is split at the channel's own interval length, before any adding up: a positive value is import, a negative value is export of its size, and the other flow is 0; `net-reversed` swaps the two. If import or export channels are present, a net channel starts as `ignore`; net cannot be combined with them.

**Separate** means a separately metered circuit, such as off-peak hot water. A battery usually cannot supply one, so it is left out of the simulation and of every bill shown.

Readings are parallel arrays, sorted by time and never overlapping:

    { start, minutes, import, export, estimated }   // instant, interval length, kWh, kWh, 1, 2 or 0

- Channels with the same role are added together. Import and export are never netted against each other. If any part of a sum is unknown, the sum is unknown; so if a meter is changed partway through a day, that day is usually lost. `separate`, `ignore` and `other` channels have no effect on readings at all.
- An interval is **complete** when every role in use has a known value. Incomplete intervals are left out of everything and reported. A missing reading is unknown, not zero.
- `estimated` is 1 if any reading that went into the interval has quality `S`, `F` or `E`, otherwise 2 if any has quality `U`, and otherwise 0. The page says that there are no estimates only of intervals with 0. Where every interval has 2, it says that the file does not show whether any of the readings used are estimates.
- For two meters with the same suffix (a meter change), each day needs only the meters that have data on that day. If both have data on one day they are added together and this is reported; but if their values are identical and not all zero, they are probably the same energy recorded twice, and the day is unknown.
- If distinct suffixes share a role, all of them are needed, from the first day to the last day each appears. A gap in one makes the interval incomplete.
- If channels in use have different interval lengths on the same day, the shorter ones are added up to the longest. An interval length may change from one day to another.
- **The period.** For each role in use, find the first and last interval with a known value on any of its channels. The period runs from the latest of the firsts to the end of the earliest of the lasts. Time in the period without a complete interval is **missing**. Data outside it is left out and reported, not counted as missing. If the period is empty there is no result.
- The user may start the period on a later date. This is offered when export is 0 for at least the first 30 days and appears later, because the meter may have recorded zeros before solar was installed, and pooling those months would understate the savings. The page asks whether that is what happened.
- If there is no export channel, the user says which is true: the home sends no power to the grid (export is 0), or export data is missing. In the second case there is no result, because the bills would be wrong. Channels without a single known value count as absent.

### The readings an answer uses

An answer uses the whole period above unless the user chooses its last 12 or 24 months. Nothing but the user changes this, and a new file or another meter starts with the whole period again.

- The last 12 months end with the last local day (section 1) that lies wholly in the period, and start on the same date a year earlier. The 24 months start two years earlier. Where that date would be 29 February in a year without one, they start on 1 March. An interval that runs past either end is left out, with the time it covers.
- They are offered only if the period starts more than two hours before them, as the file's days may be on another clock than the home's, and if they have any complete intervals.
- The readings are cut to these months before anything else is worked out. Every figure, chart and table of the answer then comes from them alone, as do the bars beside the plan's times and the comparison with a typical day beside the quotes. Time without readings in these months is missing, also at their start, so a cut file has the same bills as a file with only those days, and the same share missing unless it starts or ends with a gap. The meter step always describes the whole period.
- If too much is missing in the months chosen, there is no answer for them (section 9), whatever the rest of the file has.

**A difference between years.** If the last 12 months can be chosen, they are compared with everything before them in the period, for power bought and for power sent. Only calendar months with at least 7 days of data on both sides count, and there must be at least 6 of them. Each month's daily average is worked out on both sides, and each month counts the same: a side's figure is the plain average over these months. A difference is told if it is at least 1 kWh a day and at least 15% of the earlier figure. It says what was recorded and that a period can be chosen. It gives no cause, does not advise which period to use and changes nothing. It is about the file, so it stays whichever period is chosen.

## 5. Electricity plan

    {
      clock,           // 'local' or 'standard'
      baseRate,        // $ per kWh at all times not covered by a period
      periods: [{ name, rate, days, from, to, months }],
      exportRate, supplyPerDay
    }

- `days` is a list of weekdays, 0 for Sunday. `from` and `to` are minutes after midnight, with `to` up to 1440. If `to` is less than `from`, the period runs past midnight; its weekday and month are those of the day it starts. `from` equal to `to` is an error; all day is 0 to 1440.
- `months` is a list of months 1 to 12, or null for all year.
- Two periods that cover the same time with different rates are an error.
- A flat rate is a plan with no periods.
- An interval is charged at the rate that applies when it starts. If a period starts or ends inside an interval, this is reported.
- All rates are 0 or more. The page has no default rates.

### Highest and lowest rate

Each calendar month, on the plan's clock, has a **highest** and a **lowest** rate. They are taken from the periods that list that month, and from the base rate if those periods leave any time of the week uncovered. For this purpose each period is treated as repeating all week every week, so the answer does not depend on which weekday the month starts. A month with a single rate is **flat**.

Every instant is judged by its own month, with one exception: time that a period carries past midnight from the last day of the previous month is judged by the previous month's highest and lowest.

A **highest-rate start** is an instant at the highest rate, in a month that is not flat, when the instant just before was not at the highest rate of a month that is not flat.

A **dearer-rate start** is an instant at any rate above the lowest, in a month that is not flat, when the instant just before was not at a rate above the lowest of a month that is not flat. Going from a middle rate to the highest is not such a start. With two rates in a month the two kinds of start are the same.

### Comparing with the times in a file

If a file suggests times (section 10), a plan with periods can be compared with them. The plan **differs** if any one of its rates, or the base rate, covers times that have two different names in the file. Periods with the same name are one rate. Every weekday in all 12 months is checked, treating each month as repeating all week every week. Otherwise only the clock is left to compare: in a zone with daylight saving, local and standard time are not the same.

So names and prices do not matter, a plan entered the other way round matches, and so does one that splits a rate further, such as peak into a summer and a winter price. A plan that leaves peak out for part of the year does not.

The times are only used where the chosen zone has the same offset from UTC as the file's zone on both 1 January and 1 July. A zone has daylight saving if its own two offsets differ.

The two are drawn as bars of one day only if that shows all of the difference: every rate applies all year and pairs with one in the file, no more than two rates differ, and those of one rate differ in the same way on all the days they differ. Otherwise the difference is put in words.

## 6. Battery

Inputs: usable capacity (kWh), power limit `P` (kW), round-trip efficiency `n` (more than 0, up to 1), the power the battery uses itself (watts) and the share kept for blackouts (0 to 1). The last three are the same for all quotes. The stored level `b` starts at 0 and carries through the whole period, including across gaps. All losses are taken on discharge.

**Kept for blackouts.** `C` below is usable capacity x (1 - the share kept). It is what the battery works with from day to day, in the rules, the charging window and the comparison with a typical day (section 7). `b` counts only the energy above what is kept. Filling that part for the first time is not charged for. Quotes still show the quoted capacity.

**Power the battery uses itself.** In an interval of `t` minutes it uses `u = watts x t / 60000` kWh, at all times and whatever else it does. Only the side with the battery has this. It comes first from solar that would be sent, and the rest is added to what the home buys: with import `I` and export `E` from the meter, `E' = max(E - u, 0)` and `I' = I + max(u - E, 0)`. The rules below then run on `I'` and `E'`, so the battery may supply part of `u` as it would any other use. A quote uses this power even if its capacity or power limit is 0, or all of it is kept for blackouts. Intervals without readings are left out here as everywhere.

Of what the battery gives, `u` counts as supplied first and the home second. So what the battery is said to supply is only what the home would have bought, and what it uses itself is a flow of its own: from solar, from the grid or from the battery.

Makers' efficiency figures come from tests that charge and discharge at a set power, so what a battery uses while it waits is not in them and is counted here. In hours spent charging or discharging, some of it may be counted twice.

In an interval of `t` minutes the battery can move `p = P x t / 60` kWh, charging and discharging together. With `I` for `I'` and `E` for `E'`, in this order:

1. **Solar charge**: `s = min(E, C - b, p)`. `b += s`; export becomes `E - s`.
2. **Grid charge**, only in a charging window of a strategy that has one: `g = min(C - b, p - s)`. `b += g`; import becomes `I + g`. There is no discharge in this interval.
3. **Discharge**, if the strategy allows it now: `d = min(b x n, p - s, I)`. `b -= d / n`; import becomes `I - d`.

| Strategy | Discharges when | Grid charge |
|---|---|---|
| `any` Use any time | always | no |
| `highest` Save for the highest rate | the rate is the highest | no |
| `above-lowest` Avoid the cheapest rate | the rate is above the lowest | no |
| `grid` Highest rate, plus grid charging | the rate is the highest | yes, before highest-rate starts |
| `grid-above-lowest` Avoid the cheapest rate, plus grid charging | the rate is above the lowest | yes, before dearer-rate starts |

In a flat month every strategy behaves like `any`.

**Charging window.** For an interval at the lowest rate in a month that is not flat, add up the lowest-rate time from its start to the next start of the kind the strategy charges before (section 5). Each instant counted is at the lowest rate by the rule in section 5. The interval is in the window if that total is no more than the time needed to fill the battery: `(C x 60) / (P x t)` intervals of `t` minutes, rounded to 12 significant digits and then up to a whole number. The rounding makes 5 kWh at 3 kW exactly 20 intervals of 5 minutes, not 21. There is no window if `C` or `P` is 0, or if the rate at that start is not above the rate now, as can happen when the next month has different rates. The rate at the start itself is what counts, even if a dearer one follows it. A flat month's single rate counts as its lowest. The window depends only on the plan, not on which readings are present.

For example, with the lowest rate from 00:00 to 06:00 and from 10:00 to 15:00, a middle rate from 06:00 to 10:00 and the highest from 15:00, `grid` fills up before 15:00 only, and `grid-above-lowest` before 06:00 as well.

Both strategies follow a fixed rule: they fill the battery before every start of their kind, whatever solar is coming, and even if the rate then is too little above the lowest to make up for the losses. It is not the best possible schedule. Charge left at the end is not credited.

**Grid charging with a forecast.** Each of the two strategies has a second result: about the most that a better choice of how much to buy could save, if the later readings were known and stored power is still used at the same rates. In each charging window the grid fills the battery only up to a target level, `g = min(max(target - b, 0), p - s)`, and the targets are those that make the total interval cost over the period as low as possible. Everything else is the same: solar comes first, and the windows, the power limit, the losses and the times of discharge do not change. The best target is not always what solar will not cover. If the lowest rate is below the export rate, it can be better to fill up and send the solar, and if it is above the rate at which the power would be used x `n`, to buy nothing.

- A window is the intervals in the charging window of one start. If the battery may discharge in between, as in a flat month, the parts have a target each.
- The targets are found by working backwards over the windows with 51 levels from empty to full, then going forwards from the real level. The best of the 51 targets is improved by trying steps of 1/2,000 of `C` on each side of it. The battery is then run again with these targets by the rules above. Costs at levels in between are read off a straight line, so the targets are very close to the best rather than exactly the best.
- If the annual savings, in the first year, are no higher than those of the fixed rule, there is no second result.

No battery has a perfect forecast, so this is the better end of a range and the fixed rule the cautious end. Neither end is a limit. A battery run in another way can save more than the better end, for example by using stored power at a middle rate on some days and keeping it for the highest on others. A real battery can also do worse than the cautious end.

**Which strategies are shown.** All months flat: `any` only. No month with more than two rates: `any`, `highest` and `grid`. Otherwise all five.

## 7. Cost and annual figures

Interval cost = import x rate - export x export rate.

The data rarely covers a whole number of years, so dividing by its length would over-weight some seasons. Instead, for each calendar month `m`, pooling all years:

    annual total = sum over m of ( total in m / days of data in m ) x days(m)

where days of data is complete minutes / 1440 and `days(February)` is 28.25.

A month with less than 7 days of data is **thin**. Too little is known about it to stand for the whole month: a file on UTC+10 can end with a single hour of the next local month. Its readings are not used here. Its daily average is worked out instead from the nearest months that are not thin, one before and one after, going round from December to January: a straight line between the two, by number of months. The page says which months were filled in this way. If every month is thin, use total x 365.25 / days of data.

Filling in uses the neighbouring months' costs, so if the plan's rates change with the season, a filled month can carry the wrong season's rates. A missing midwinter or midsummer month is also smoothed over, because it is usually more extreme than its neighbours. These are reasons why a result with a thin month is marked doubtful (section 9).

So a file with some months in it more often than others, such as three years and one more winter, does not weigh those months more.

Annual bill = annual energy cost + supply charge x 365.25. The bill for month `m` is its daily average cost plus the supply charge, x days(m), so the twelve add up to the annual bill. Annual savings = annual bill without the battery - annual bill with it.

This assumes missing readings are spread evenly through each month. A battery can add to the bills, by the power it uses itself.

### The bill by part

The cost of each named rate, the cost at all other times, the solar credit and the supply charge. Periods with the same name are one part, and a part is left out if its hours never occur in the readings. Each part except the supply charge is made annual on its own with the rule above, so the parts add up to the annual bill, without and with the battery. The page shows whole dollars and says so if those do not add up.

### Typical day and real months

The typical day shows average import and export by time of day, in slots of 30 minutes or the longest interval length, whichever is longer. Real months show what the meter recorded in each month, for comparing with bills. A real month is shown as complete if nothing is missing except up to two hours where the file starts or ends, because the file's days may be on another clock than the home's. The typical day is on the plan's clock, so that its hours line up with the rates. If the plan stays on standard time and the clocks move, the page says so at the chart. In both, an interval that spans two slots or two months is shared between them by time. Bills use the month in which an interval starts.

A typical day can be of the whole year, a month, a season or only some days of the week. The seasons are December to February and June to August. Which one is summer comes from the home's time zone: every zone in Australia is in the south, and elsewhere the half of the year with daylight saving is summer. If the zone does not tell, the page names the months.

### Every day of the period

Days, and the times within them, are on the home's own clock (section 1). An interval that runs past the end of a slot or a day is shared by time.

- The picture of the whole period has a cell for each slot of each day, in slots as in the typical day. When clocks go forward the skipped cells stay empty, and when they go back a cell has the readings of both hours and shows their average power. The hours of a week are drawn in the same way. A cell with no readings in the period is marked, so that it is not taken for one without power.
- A first or last day with two hours or less of the period in it is not drawn, because the file's days may be on another clock than the home's.
- A battery **fills up** on a day if charging makes it full on that day. One that is full all day does not.
- With more days than fit on the screen, neighbouring days are averaged. Missing readings are not counted in the average.

**12 calendar months are shown at a time**, the latest first. One month left over joins the earliest 12, so that a year from the middle of a month is one view of 13 calendar months.

- A block of the **typical days** is one hour of one calendar month. Its colour is for the average power bought minus the average power sent over the minutes with readings, purple above zero and yellow below. In **every day**, a cell has the colour of the larger of the two.
- The strongest colour is the same for all views, and without and with the battery. It is the power that all but 1 in 200 cells are at or below, or all but 1 in 50 blocks.
- A month is marked as part missing if any reading in it is missing, and as part if some of it is outside the file.

**What the battery changes** is worked out for the months on show. Each of these is left out if it comes to less than 1 kWh.

- Spare solar stored, and power taken from the grid to fill the battery, at the lowest rate. The hours outlined are the fewest with at least 80% of it, in the months with at least 5% of what the busiest month has. They are in a row, past midnight if need be, unless hours without any of it come between hours with some. Then each stretch of hours with some can have a run of its own, or none.
- What the battery supplies, as a share of what the home would have bought: at the highest rate of the month if the home buys and the battery supplies at least 1 kWh then, or else in the fewest hours in a row with at least 80% of what it supplies.
- What is still bought while the battery is empty: only at the highest rate if the home buys at least 1 kWh then, and at any rate if not. It is left out if it is less than 3% of what the home would have bought at those times. The months outlined are those with at least a third of what the highest month has, or every month if those hold too little of the whole. The hours are found in the same way as for solar and the grid.
- A colour is said to fade, appear, get stronger or stay only if it does so in the blocks outlined.

**What the battery saved in some days** is the interval cost of those days without the battery minus the cost with it, from the readings, the rates and the state of the battery at the time. The cost is that of the power bought less the solar credit, and can be below zero. The supply charge is left out, as it is the same in both. Nothing is taken off for wear and nothing is filled in, so all the days add up to the saving over the period itself. The annual saving weighs the same amounts by month, as above, so the two can differ even for a file of one whole year.

**Weeks** are seven days, counted back from the last day that is in the file for all but two hours or less. Days left over at the start are in no week, and only the months of the whole file have them. A week goes with the 12 months that have its last day. A file with less than seven days has one shorter week.

The **week it saves most** and the **week it saves least** are the ones of these weeks with the highest and the lowest amount. Only weeks with all their readings count, except for up to two hours where the file starts or ends. If there are none, no week is picked.

### The size of a battery

The page holds `C`, the usable capacity without what is kept for blackouts, against a typical day in summer and one in winter. This is a picture to help with a quote. No bill, saving or verdict uses it.

- **Days** are local days with every minute covered by complete intervals. An interval that spans two hours or two days is shared between them by time. Summer and winter are the seasons above, pooled over all years. A season with less than 7 whole days is not shown.
- **Solar hours**: add up import and export for each local hour over the season's days. The solar hours are the shortest stretch, going round midnight if need be, that holds every hour with more export than import. Without any such hour there are none.
- **Spare solar** is a day's export. **Power bought** is a day's import outside the season's solar hours, on that calendar day, and so all of its import if there are no solar hours. The page says which hours are counted.
- **Typical** is the median of the days. There is "usually enough" spare solar if the median is at least `C`, and `C` is "at least as much as this home usually buys" if the median bought is at most `C`. "Every day" and "never" are said only if it holds for every one of the season's days, or for none. Losses and the power limit are left out of this comparison.

## 8. Payback

The data says what a battery would have saved in the past. Payback and savings over a warranty go on past it, so they stand on an assumption: they are what would happen if this use and these rates repeated every year, with the battery wearing as assumed. The tool does not predict how a household, its use or its rates will change.

**Wear is lost capacity.** `w` is yearly wear. In year `N` the battery holds `capacity x (1 - w)^(N - 1)`, less the share kept for blackouts. The savings of that year are what the strategy saves with that capacity over the same typical year, worked out as in sections 6 and 7. The power limit, the efficiency and the power the battery uses itself stay the same. So a battery with capacity to spare loses little by wear, one that is used in full every day loses the full share, and one that has become small can cost more to run than it saves. A perfect forecast chooses its targets again for the capacity of each year. No year with one counts as worse than the same year by the fixed rule, or gives out more energy, as the fixed rule has the battery as full as it can be before each use. The figures of the first year have no wear in them.

Savings are spread evenly within a year.

- **Payback** is the first time that total savings reach the price, or never.
- **Savings over the warranty** adds up the years until the warranty ends, including a part year.
- **Gain or loss** = savings over the warranty - price.
- **Break-even price** = savings over the warranty, or none if that is 0 or less.

**A limit on energy.** A quote can have a limit `L` on the energy that its warranty covers, entered in MWh. The energy of a year is all that the battery gives out in it, to the home and for its own use, after losses. It is spread evenly within the year. If the total reaches `L` before the quoted years are up, the warranty ends then: after `n` whole years that gave `G` in total, and a next one that gives `g`, at `n + (L - G) / g` years. Each strategy has its own end, and so has each with a forecast. Everything over the warranty uses it: savings, gain, break-even price, verdict and ranking. So does the choice of strategy, but a strategy that saves nothing by its end is compared by the lower of that total and the one over all the quoted years. Otherwise one that costs more each year could be chosen for wearing out the warranty sooner. Payback does not. A limit that is not reached changes nothing. Warranties measure energy in different ways, so the page asks people to check. The limit belongs to a quote, so where sizes are compared (section 9) each quote has its own.

**Cycles.** The full cycles of the first year are the energy given out in it, divided by `efficiency x capacity`: how often the usable capacity would be emptied to give that much. `capacity` is all of it, with what is kept for blackouts. These and the energy over the warranty are for the strategy of the verdict without a forecast, and are shown as estimates.

Price rises and any value after the warranty are left out. So are interest and other returns that the purchase price could have earned, and interest paid on borrowing it.

**Which years are run.** Year 1 to 28, or to one and a half times the longest warranty if that is later, are run one by one without a forecast. After them, and with a forecast, only some years are run. The years between are read off a parabola through three of them, by the capacity. Two more years are run to check it, and if it is more than 25 cents or 5 kWh off in either, the same is done for each half. In tests against running every year, this moved savings over a warranty by less than 1 dollar.

**Never.** Years are listed until the battery holds 1/32 of its capacity, but no more than 1,000. After that savings are taken to fall in a straight line with the capacity, to what a battery that holds nothing saves. That is 0, or less if it uses power itself. If the total can still reach the price this way, payback is after the last year listed, which the page calls more than 25 years. If not, it is never. With a forecast, what it adds to the fixed rule is taken to go down to nothing in the same way after the years of the charts.

**Another price.** The page can show the answer at a price other than the quoted one. The price changes only the payback and the gain or loss, and with them the verdict. The battery is not run again, as the price does not change the bills or which way of running it saves the most.

## 9. Verdict

Each quote is judged over its own warranty, up to when a limit on energy ends it, using the strategy with the highest savings over that warranty, as wear takes more from some strategies than from others. Ties go to the first in the order of the table in section 6. The verdict names the strategy. Grid charging counts here by its fixed rule, never by its forecast.

In this order:

1. **Cannot say**: more than 10% of the period is missing, or two or more calendar months are thin, or export data is missing.
2. **Does not save**: savings in the first year are 0 or less.
3. **Too close to call**: the gain or loss is within 5% of the price.
4. **Pays back**: there is a gain.
5. **Does not pay back**: there is a loss.

A verdict other than the first is marked **doubtful** if more than 1% of the period is missing, one calendar month is thin, or more than 10% of the intervals used have an `estimated` of 1.

Quotes are ranked by gain or loss over their own warranties.

**The range.** Next to the verdict the page also gives the yearly savings and the payback with a perfect forecast (section 6), from the grid charging strategy that saves the most over the warranty with one, if these save at least 10 dollars, pounds or euros a year more than the strategy of the verdict, and at least 2% more. It does so too if they give another verdict by the rules above, which it then names, unless the savings are the same in whole dollars. There is no range if the forecast saves less over the warranty or pays back later. The table of strategies gives the range of each grid charging strategy against its own fixed rule in the same way. Rankings, charts and other tables use the cautious end.

With several quotes, the page also names the others that would get another verdict with a perfect forecast. It then puts the quotes in order again, each with the higher of its savings over the warranty with and without the forecast, and applies the rules below. If other quotes would be put first, or not the same ones together, it says which.

With several quotes, the one put first is the highest ranked that pays back. If none does, it is the highest ranked that saves anything, whether or not it is too close to call: that is the one that comes closest. Quotes whose gains or losses, in whole dollars, are within 1 of the first are put first with it: only those that also pay back if the first does, and otherwise any that save. A quote that is too close to call can come out as far ahead as the one put first or further, which is then said.

A longer warranty counts more years of savings, so a quote can be put first that is behind for as long as another one lasts. If a quote that ranks below the first lowers the bills, has a warranty that ends sooner, and would be ahead of it by more than 1 when that warranty ends, the page says so.

Batteries of different capacity are compared in steps, from each capacity to the next one up, using the highest ranked quote of each capacity. A step gives the change in price, in the first year's savings and in the savings over the warranty, each quote over its own. It also gives any change in the power limit or the warranty. If either battery adds to the bills, the bills are compared instead of the savings.

## 10. Converter

The user's file becomes NEM12 text in kWh. All import is written as suffix `E1` and all export as `B1`; a signed column is split into the two, reading by reading. Rows the user marks `separate` or `ignore` are left out, and the page says so.

The clock is UTC+10. If readings do not line up with whole intervals on that clock, as with hourly readings in South Australia and the Northern Territory, the zone's standard time is used instead, or failing that the fixed offset the user chose. The fourth field of the 100 record is `HBSIM` followed by the clock's offset as sign, hours and minutes, such as `HBSIM+1000` or `HBSIM+0930`. The reader recognises it, so a downloaded file needs no questions about its clock or channels.

- **Input**: comma, semicolon or tab separated text, with quoted fields. Files may have lines before the column names. Spreadsheet files are refused with advice to save as CSV.
- **Layouts**: *long*, with one reading in each row, or *wide*, with one row per day and a column for each interval. The interval columns are headed with times, or with the numbers 1 to 24, 48, 96 or 288 in order.
- **Time columns**: date and time together or apart; the time is the start or the end of the interval. An end of 23:59, or any time ending in :59 seconds, is rounded up to the next minute. Midnight as an end time can carry the date of the day that is ending or of the day that is starting. The order of the rows shows which; if it does not, the date is taken as written. The user can change it, and confirms from the preview.
- **Dates**: day first, month first, year first, or with month names. If the file's dates fit both day first and month first, the user is asked. Times may be 12 or 24 hour, with or without a colon, such as `0030`. A cell holding a range, such as `00:00 - 00:30`, gives the start. A time with its own offset, such as `Z` or `+10:00`, uses it.
- **Clock**: local time, standard time, or a fixed offset. The user is asked unless the file states it: an offset in the times or in a column heading, such as `UTC+10:00`; plain `UTC` or `GMT` means an offset of 0. A heading with two offsets, or that says local as well as an offset, does not settle it. The question is only left out where every choice means UTC+10 all year, as in Queensland.
- **Quality**: an optional column. `A`, `E`, `S`, `F` and `N`, and words starting with actual, estimate, substitute, final or missing, are kept as the matching letter. Without a quality column, or where it is blank or has any other text, the file does not show whether a reading is an estimate, and its quality is `U`. A column headed as a yes or no question about estimates is read as `E` for yes and `A` for no. Where rows are added together the first of `N`, `E`, `S`, `F`, `U`, `A` that occurs is kept.
- **Energy**: separate import and export columns, of which there may be several, such as peak and off-peak, that are added together; one signed column, with the user saying which sign is import; or one value column plus a column saying what each row is, whose values the user assigns to `import`, `export`, `separate` or `ignore`. Units are kWh, Wh or kW. kW is multiplied by the interval length in hours.
- **Asking about energy**: the user confirms which columns or types are import and export, unless every heading used plainly says so and no other column of numbers is left unexplained. Columns for a tariff, price, voltage or similar are never suggested. A column that looks like a running total, including one that restarts each day, is always asked about.
- **Warning**: average import or export above 150 kWh a day is reported, whatever the user chose, because it usually means the wrong column or unit.
- Rows with the same time and the same role but different types are added together. For the same type they are duplicates: with identical values one is dropped, otherwise it is an error. The exception is the repeated hour below.
- **Which rows an interval needs.** Types that hardly ever share an interval, such as peak and off-peak, count as one group. A group is *regular* if, on the days it has rows, it has them for at least 90% of the day on more than half of those days, counted on UTC+10. A regular group is needed in every interval from its first row to its last, so a missing row or a missing run of days makes that flow unknown. A group that is not regular, such as a heater with rows only while it runs, is not required. Any group that is not regular, or that starts later or stops earlier than the others in its flow, is reported by name, when the flow has more than one group. So is an irregular type that shares a group with a main type only because the main type's rows are missing: their days are not whole even together, or the main type has rows at those times on at least 85% of its days. If a day has rows for only one flow in a file that has both, the other is unknown.
- **Side-by-side columns** are grouped the same way, but every group is needed in every row of the file, however often it is blank, because a blank cell is a missing reading. A column with no values at all is ignored.
- **Blank markers**: `N/A`, `NA`, `NULL`, `NaN` and dashes count as blank.
- **Decimal marks**: numbers may use a full stop or a comma as the decimal mark, and the other one between groups of exactly three digits, as in `1,234.5` or `1.234,5`. One decimal mark holds for all the columns in use. The first number that only one mark can explain settles it, such as `0,10`, `12,5`, `1,234,567` or `0.5`. If there is none but some numbers look like `1,234`, with one to three digits other than a lone 0 before the comma and exactly three after it, they could be thousands or decimals, and the user is asked. Without any commas a full stop is the decimal mark, so `1.234` is not asked about. Any other form, such as `12,34,5`, is an error, and so is a number that does not fit the decimal mark in use.
- **Extra values**: a comma inside a number that is not in quotes splits it in a comma separated file, and the parts may still look like readings. So rows used for readings that have a value beyond the last named column are reported. A column with a value in every row only lacks a name, so there only values beyond it are reported, unless commas separate the columns and the values without a name are all bare digits, as split decimal commas leave. Without a row of names, rows are compared with the most common number of cells in a row. Empty cells do not count.
- **Negative export**: an export column whose values are never above 0 and sometimes below it is read with the sign removed, and this is reported.
- **End times** on a local clock are first turned into start times on the clock face, by subtracting the interval length. The rules below then apply to the start. If that start was skipped because clocks went forward, the end time itself is used to find the interval, unless another row already supplies it, in which case the row is ignored.
- **Order**: a file that runs newest first is reversed before the rules below are applied.
- **When clocks go back**, a local time happens twice. In a long file, repeated rows are taken in file order, the earlier instant first. A file that records the true clock time at the end of each interval shows the end of the hour twice instead; the second is the interval just before the clocks change. More rows than there are real intervals make the time unknown. In a wide file there is only one value for two real intervals, so both are unknown. If a long file has only one row for a repeated time, it is also unknown.
- **When clocks go forward**, readings for the skipped time are ignored.
- Interval length is worked out for each day and flow, and must be 5, 15, 30 or 60 minutes. A new 200 record is written when it changes, as when a meter moves from 30 to 5 minutes. A day whose rows cover less than 12 hours, or whose spacing is not one of these lengths, takes the length of the nearest day where it is clear, unless its own rows are closer together at an allowed length. If the length changes during a day, or a short day is spaced only at a longer allowed length than its neighbours, readings that could be of either length are unknown and reported. The same goes for a reading beside a day of longer intervals that has room for the longer length. Instants must line up with whole intervals from midnight on the output clock.
- A row with neither a date nor a number, such as a note, and a row labelled as a total, is skipped and counted. Any other row that cannot be read is an error, except rows marked `separate` or `ignore`, which are not read.
- Files using more than 100 types are refused.
- Unknown readings are written with quality `N` and the value 0. Days the user's file has no rows for are left out; days whose readings are all unknown are written.
- NEM12 has no letter for `U`, and `A` would say something the user's file does not. So the quality is left blank, which is read as `U` when the file is loaded again. NEM12 itself does not allow a blank there, so other tools may refuse the file.
- Values are written in full, never rounded or in exponential form, so that a downloaded file gives identical results when it is loaded again.

### Times from labels

A file that names the rate of each reading, such as peak or off-peak, shows when each rate applies. The converter works out the days, hours and clock:

    {
      zone, clock,                              // clock is 'local' or 'standard'
      rates: [{ name, times: [{ days, from, to }] }],   // days, from and to as in section 5
      rest                                      // the name of the rate at all other times
    }

This is extra information. The energy, issues and results are the same with and without it. If any rule here is not met, there is none.

- **Labels** are the texts in the column that says what each row is, on rows assigned to `import`. There must be 2 to 4, not counting blank ones. Side-by-side columns suggest nothing.
- **Labelled readings**: a reading has the label of its row if its value is known, which leaves out readings at an unknown time. An interval with rows for several labels has the one that is above zero. If several are, the rate changed during the interval, so it agrees with no label but still counts as a reading. If none is, it says nothing and is left out.
- **Cells**: the week is divided into cells as long as the shortest of these readings. A longer reading counts in every cell it covers, even in part. This is done on local time and on standard time. A clock is *clean* if every cell has at least 4 readings and at least 80% of them have the same label, which allows for public holidays. That is the cell's label. A label that no cell has is left out, and at least 2 must remain.
- **Clock**: clocks move if the zone's offset on 1 January and 1 July differs in any year of the file, or if some reading is at a time when the zone is not on standard time (section 1), as during Ramadan in Morocco. If they move, exactly one clock must be clean. If both are, as when the file covers only summer, it cannot tell them apart. The clean one must also have more readings that agree with the label of their cell than the other, as a few wrong labels could spoil a single cell of the right clock. If clocks do not move, the clock is `local`. Standard time is not suggested where the offsets on 1 January and 1 July are the same in the last year of the file, because plans there are always taken to be on local time.
- **Changes**: a changed plan or a short season can be too short to show in the cells. So at each time of day the readings are also taken in order of time, whatever is missing between them. Nothing is suggested if 4 readings on one weekday do not have the label of their cell, or 7 over all the weekdays that have the same hours, in a row or with one that has it among them. Public holidays never run that long. **A change that lasted less than four weeks can be missed**, above all at the end of the file, where it may be the plan that applies now. If only one weekday changed, a holiday, a wrong label or a missing day on that weekday can hide a change of up to five weeks, or longer if there are several. This is one reason to check the times against the plan.
- **Times** are the runs of cells with the same label on each day, and days with the same run share one time. A run that reaches midnight and goes on the next day is one time that ends the next day, unless it would last 24 hours or more, which section 5 does not allow. Nothing is suggested if a rate other than the rest needs more than 3 times.
- **The rest** is the label that reads as off-peak. If there is none, or more than one, it is the one of them that covers the most of the week.
- **Names**: a label that contains "off", "non", "out of" or "outside" and then "peak", with nothing or only spaces and marks between them, becomes "Off-peak". Otherwise one with "shoulder" becomes "Shoulder" and one with "peak" becomes "Peak", in any case. If two labels would get the same name, or a label has none of these words, it is used as written: commas, double quotes, semicolons, vertical bars, line breaks and invisible characters become spaces, it is cut to 30 characters, and a number is added if the name is taken, ignoring case. Nothing is suggested if nothing is left of a name.

**In the NEM12 file** the times are kept with the first 300 record whose readings are all `A` or all `U`, as reason code `0`, free text, and a reason description such as:

    HBSIM times 1;Australia/Hobart;standard;Off-peak;Peak|12345 0700-1000|12345 1600-2100

After `HBSIM times 1` come the zone, the clock, the name of the rest and then each rate: its name and its times, each with the weekdays, 0 for Sunday, and the start and end. Midnight as an end is `2400`. If the text is longer than 240 characters or there is no such record, it is left out. The reader looks for it only in a file with the `HBSIM` marker in its 100 record. It ignores the text unless it has this form, a known zone, 2 to 4 different names as above, 1 to 3 times for each rate and no overlap between rates, or if there are several that differ. Text edited by hand that meets all this is used as it stands.

### Aurora Energy

Files whose columns are `Date, Time Start, Time End, Tariff, kWh` are recognised, with or without empty columns after them. The zone is `Australia/Hobart` and the clock is local. `T140` is export, `T93PEAK` and `T93OFFPEAK` are import; other tariffs are assigned by the user.

These files can pair a local time with the UTC date, which puts early-morning readings on the previous day. The file is read both ways, and each reading is scored by adding rows that match no real time, missing intervals between first and last, and Tariff 93 rows whose peak or off-peak label does not match that tariff's hours (Monday to Friday, 07:00-10:00 and 16:00-21:00 standard time). The lower score is suggested, and a tie suggests the dates as written.

The suggestion is used without asking only if the Tariff 93 labels settle it: they disagree with one reading in at least 10 more rows than with the other. Otherwise only the edges of the file tell the two apart, and one missing reading there could move every early-morning reading by a day, so the user is shown an example and asked, unless no row's date depends on the answer. The labels must also favour the reading with the lower score. With UTC dates, a reading that could belong to either of two days when clocks go forward is unknown, and reported.

## 11. Not included

Demand charges, tiered rates, wholesale prices, export rates that vary by time of day, virtual power plant payments, quotes that bundle new solar, limits on warranty throughput that are not entered, and separately metered circuits. Efficiency can also be lower than entered when a battery supplies only a little power at a time, which matters most for large systems. What backup power is worth in a blackout is not counted. Each could change the answer. Peaks shorter than the meter's interval are not visible in the data. Where use goes above the battery's power limit inside an interval, the rest comes from the grid, so savings can be overstated, most of all with a low power limit.
