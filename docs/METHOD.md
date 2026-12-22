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
- A day number counts days since 1970-01-01 on the file's own fixed clock. `minutes` is the interval length. `values` is a `Float64Array` of kWh, with `NaN` for an unknown reading. `quality` is a string with one letter per interval: `A` actual, `S` or `F` substituted, `E` estimated, `N` missing.
- The reader also returns `offsetMinutes` (the file's clock) and `issues`, a list of `{ code, line, count, ... }`. A file that cannot be used throws an `InputError` with `code`, `line` and details. Page wording is kept separate from these codes.

## 3. NEM12 files

- The clock is UTC+10 all year, unless the user says otherwise. Files from Western Australia and the Northern Territory may use another clock, so the page asks for those zones. A file written by this tool's converter states its clock in the 100 record (section 10), which is always used without asking.
- The number of values in a 300 record comes from the interval length in its 200 record, never from the width of the row. Extra empty trailing fields are ignored, and missing optional trailing fields are allowed.
- Lengths of 5, 15 and 30 minutes are standard. **60 minutes is this tool's own extension**, for data that is only available hourly.
- Suffixes: `D`, `E`, `F` import; `A`, `B`, `C` export; `N` net (positive is import, unless the user says the opposite). Others, including reactive power, are `other` and are not used. Suffixes with the same number, such as `D1`, `E1` and `F1`, can be several measurements of one flow. Only one starts selected: the master (`E`, `B`) if present, then the average (`D`, `A`), then the check (`F`, `C`).
- Units: Wh, kWh and MWh, in any case. Other units make the channel `other`.
- Quality: `A`, `S`, `F` and `E` carry usable values. `N` was withdrawn from the standard in 2021 but appears in older files; it means unknown, whatever number is given. `V` means the quality is set by the 400 records that follow. Intervals no 400 record covers are unknown. 400 records never change values.
- Blank values are unknown. On `net` channels values may be negative. On `import` and `export` channels a negative or unreadable value is an error. Values on `other` channels are not checked.
- A blank or unrecognised quality letter is treated as `A` and reported. 400 records after a 300 record that is not `V` are applied in the same way: they replace the quality of the intervals they cover.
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

    { start, minutes, import, export, estimated }   // instant, interval length, kWh, kWh, true or false

- Channels with the same role are added together. Import and export are never netted against each other. If any part of a sum is unknown, the sum is unknown; so if a meter is changed partway through a day, that day is usually lost. `separate`, `ignore` and `other` channels have no effect on readings at all.
- An interval is **complete** when every role in use has a known value. Incomplete intervals are left out of everything and reported. A missing reading is unknown, not zero.
- `estimated` is true if any reading that went into the interval has quality `S`, `F` or `E`.
- For two meters with the same suffix (a meter change), each day needs only the meters that have data on that day. If both have data on one day they are added together and this is reported; but if their values are identical and not all zero, they are probably the same energy recorded twice, and the day is unknown.
- If distinct suffixes share a role, all of them are needed, from the first day to the last day each appears. A gap in one makes the interval incomplete.
- If channels in use have different interval lengths on the same day, the shorter ones are added up to the longest. An interval length may change from one day to another.
- **The period.** For each role in use, find the first and last interval with a known value on any of its channels. The period runs from the latest of the firsts to the end of the earliest of the lasts. Time in the period without a complete interval is **missing**. Data outside it is left out and reported, not counted as missing. If the period is empty there is no result.
- The user may start the period on a later date. This is offered when export is 0 for at least the first 30 days and appears later, because the meter may have recorded zeros before solar was installed, and pooling those months would understate the savings. The page asks whether that is what happened.
- If there is no export channel, the user says which is true: the home sends no power to the grid (export is 0), or export data is missing. In the second case there is no result, because the bills would be wrong. Channels without a single known value count as absent.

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

## 6. Battery

Inputs: usable capacity `C` (kWh), power limit `P` (kW), round-trip efficiency `n` (more than 0, up to 1). The stored level `b` starts at 0 and carries through the whole period, including across gaps. All losses are taken on discharge.

In an interval of `t` minutes the battery can move `p = P x t / 60` kWh, charging and discharging together. With import `I` and export `E`, in this order:

1. **Solar charge**: `s = min(E, C - b, p)`. `b += s`; export becomes `E - s`.
2. **Grid charge**, only in a charging window of a strategy that has one: `g = min(C - b, p - s)`. `b += g`; import becomes `I + g`. There is no discharge in this interval.
3. **Discharge**, if the strategy allows it now: `d = min(b x n, p - s, I)`. `b -= d / n`; import becomes `I - d`.

| Strategy | Discharges when | Grid charge |
|---|---|---|
| `any` Use any time | always | no |
| `highest` Save for the highest rate | the rate is the highest | no |
| `above-lowest` Avoid the cheapest rate | the rate is above the lowest | no |
| `grid` Highest rate, plus grid charging | the rate is the highest | yes |

In a flat month every strategy behaves like `any`.

**Charging window.** For an interval at the lowest rate in a month that is not flat, add up the lowest-rate time from its start to the next highest-rate start. Each instant counted is at the lowest rate by the rule in section 5. The interval is in the window if that total is no more than the time needed to fill the battery: `(C x 60) / (P x t)` intervals of `t` minutes, rounded to 12 significant digits and then up to a whole number. The rounding makes 5 kWh at 3 kW exactly 20 intervals of 5 minutes, not 21. There is no window if `C` or `P` is 0, or if the rate at that start is not above the rate now, as can happen when the next month has different rates. A flat month's single rate counts as its lowest. The window depends only on the plan, not on which readings are present.

The `grid` strategy is a fixed rule: it fills the battery before every highest-rate period, whatever solar is coming. It is not the best possible schedule. Charge left at the end is not credited.

**Which strategies are shown.** All months flat: `any` only. No month with more than two rates: `any`, `highest` and `grid`. Otherwise all four.

## 7. Cost and annual figures

Interval cost = import x rate - export x export rate.

The data rarely covers a whole number of years, so dividing by its length would over-weight some seasons. Instead, for each calendar month `m`, pooling all years:

    annual total = sum over m of ( total in m / days of data in m ) x days(m)

where days of data is complete minutes / 1440 and `days(February)` is 28.25.

A month with less than 7 days of data is **thin**. Too little is known about it to stand for the whole month: a file on UTC+10 can end with a single hour of the next local month. Its readings are not used here. Its daily average is worked out instead from the nearest months that are not thin, one before and one after, going round from December to January: a straight line between the two, by number of months. The page says which months were filled in this way. If every month is thin, use total x 365.25 / days of data.

Filling in uses the neighbouring months' costs, so if the plan's rates change with the season, a filled month can carry the wrong season's rates. A missing midwinter or midsummer month is also smoothed over, because it is usually more extreme than its neighbours. These are reasons why a result with a thin month is marked doubtful (section 9).

Annual bill = annual energy cost + supply charge x 365.25. Annual savings = annual bill without the battery - annual bill with it.

This assumes missing readings are spread evenly through each month.

### Typical day and real months

The typical day shows average import and export by time of day, in slots of 30 minutes or the longest interval length, whichever is longer. Real months show what the meter recorded in each month, for comparing with bills. A real month is shown as complete if nothing is missing except up to two hours where the file starts or ends, because the file's days may be on another clock than the home's. In both, an interval that spans two slots or two months is shared between them by time. Bills use the month in which an interval starts.

## 8. Payback

`w` is yearly wear. Savings in year `k` are `annual savings x (1 - w)^(k - 1)`, spread evenly within a year.

- **Payback** is when total savings reach the price, or never. Savings of 0 or less never pay back.
- **Savings over the warranty** adds up the years of the quoted warranty, including a part year.
- **Gain or loss** = savings over the warranty - price.
- **Break-even price** = savings over the warranty, or none if that is 0 or less.

Interest, price rises and any value after the warranty are left out.

## 9. Verdict

Each quote is judged over its own warranty, using the strategy with the highest annual savings. Ties go to the first in the order of the table above. The verdict names the strategy.

In this order:

1. **Cannot say**: more than 10% of the period is missing, or two or more calendar months are thin, or export data is missing.
2. **Does not save**: annual savings are 0 or less.
3. **Too close to call**: the gain or loss is within 5% of the price.
4. **Pays back**: there is a gain.
5. **Does not pay back**: there is a loss.

A verdict other than the first is marked **doubtful** if more than 1% of the period is missing, one calendar month is thin, or more than 10% of the intervals used are `estimated`.

Quotes are ranked by gain or loss over their own warranties.

## 10. Converter

The user's file becomes NEM12 text in kWh. All import is written as suffix `E1` and all export as `B1`; a signed column is split into the two, reading by reading. Rows the user marks `separate` or `ignore` are left out, and the page says so.

The clock is UTC+10. If readings do not line up with whole intervals on that clock, as with hourly readings in South Australia and the Northern Territory, the zone's standard time is used instead, or failing that the fixed offset the user chose. The fourth field of the 100 record is `HBSIM` followed by the clock's offset as sign, hours and minutes, such as `HBSIM+1000` or `HBSIM+0930`. The reader recognises it, so a downloaded file needs no questions about its clock or channels.

- **Input**: comma, semicolon or tab separated text, with quoted fields. Files may have lines before the column names. Spreadsheet files are refused with advice to save as CSV.
- **Layouts**: *long*, with one reading in each row, or *wide*, with one row per day and a column for each interval. The interval columns are headed with times, or with the numbers 1 to 24, 48, 96 or 288 in order.
- **Time columns**: date and time together or apart; the time is the start or the end of the interval. An end of 23:59, or any time ending in :59 seconds, is rounded up to the next minute. Midnight as an end time can carry the date of the day that is ending or of the day that is starting. The order of the rows shows which; if it does not, the date is taken as written. The user can change it, and confirms from the preview.
- **Dates**: day first, month first, year first, or with month names. If the file's dates fit both day first and month first, the user is asked. Times may be 12 or 24 hour, with or without a colon, such as `0030`. A cell holding a range, such as `00:00 - 00:30`, gives the start. A time with its own offset, such as `Z` or `+10:00`, uses it.
- **Clock**: local time, standard time, or a fixed offset. The user is asked unless the file states it: an offset in the times or in a column heading, such as `UTC+10:00`; plain `UTC` or `GMT` means an offset of 0. A heading with two offsets, or that says local as well as an offset, does not settle it. The question is only left out where every choice means UTC+10 all year, as in Queensland.
- **Quality**: an optional column. `A`, `E`, `S`, `F` and `N`, and words starting with actual, estimate, substitute, final or missing, are kept as the matching letter. Without a quality column, or for any other text, known readings are written as `A`. A column headed as a yes or no question about estimates is read as `E` for yes and `A` for no. Where rows are added together the first of `N`, `E`, `S`, `F`, `A` that occurs is kept.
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
- Values are written in full, never rounded or in exponential form, so that a downloaded file gives identical results when it is loaded again.

### Aurora Energy

Files whose columns are `Date, Time Start, Time End, Tariff, kWh` are recognised, with or without empty columns after them. The zone is `Australia/Hobart` and the clock is local. `T140` is export, `T93PEAK` and `T93OFFPEAK` are import; other tariffs are assigned by the user.

These files can pair a local time with the UTC date, which puts early-morning readings on the previous day. The file is read both ways, and each reading is scored by adding rows that match no real time, missing intervals between first and last, and Tariff 93 rows whose peak or off-peak label does not match that tariff's hours (Monday to Friday, 07:00-10:00 and 16:00-21:00 standard time). The lower score is suggested, and a tie suggests the dates as written.

The suggestion is used without asking only if the Tariff 93 labels settle it: they disagree with one reading in at least 10 more rows than with the other. Otherwise only the edges of the file tell the two apart, and one missing reading there could move every early-morning reading by a day, so the user is shown an example and asked, unless no row's date depends on the answer. The labels must also favour the reading with the lower score. With UTC dates, a reading that could belong to either of two days when clocks go forward is unknown, and reported.

## 11. Not included

Demand charges, tiered rates, wholesale prices, export rates that vary by time of day, virtual power plant payments, quotes that bundle new solar, limits on warranty throughput, and separately metered circuits. Each could change the answer. Peaks shorter than the meter's interval are not visible in the data.
