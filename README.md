# Home Battery Simulator

See what a battery would have saved you, using your own meter data.

**Use it here: <https://japh.github.io/home-battery-simulator/>**

It helps answer one question: does buying and installing this battery make financial sense for me?

You give it your smart meter data, your electricity rates and a battery quote. It replays your past usage with that battery in place, reading by reading, and shows:

- whether the battery pays for itself before its warranty ends
- the most you could pay for it and still break even
- your yearly bill with and without it.

It is free, there is no account, and your file stays on your computer. The result is an estimate, not financial advice.

## How to use it

1. **Get your meter data**, ideally for the last 12 months or more. [See below](#getting-your-meter-data).
2. **Choose the file** on the page and say where the home is.
3. **Enter your rates** from a recent bill: what you pay for power, what you are paid for solar, and the daily supply charge.
4. **Enter the quote**: the installed price after rebates, usable capacity in kWh, power limit in kW, and warranty in years. If the warranty also ends after a set amount of energy, often called throughput, you can enter that limit in MWh. You can compare up to six quotes.

If your file covers more than a year, the answer uses all of it. Beside the dates on the answer you can choose the last 12 or 24 months instead.

To look around first, choose **See it with example data**. The example home and quote are invented.

## Files it can read

- **NEM12**, the standard format for Australian meter data, works straight away. These files often end in `.csv`, which is fine.
- **Any other CSV** of interval readings is converted on the page. You check which columns are which, see a preview, then use the result. Files with Aurora Energy's columns (`Date, Time Start, Time End, Tariff, kWh`) are recognised automatically.

Readings must be 5, 15, 30 or 60 minutes apart. Daily or monthly totals are not enough, because a battery changes *when* you use power. If you have a spreadsheet, save it as CSV first.

You can download a converted file and use it here again later. It is NEM12 with a few differences of our own: a marker in the header that records the file's clock, 60 minute readings if your data is hourly, and no quality code where your file does not show whether a reading is an estimate. Other tools may not accept it.

Homes outside Australia can use the converter too. Amounts can be in dollars, pounds or euros.

## Getting your meter data

You need a meter that records your use at least every hour, usually called a smart, interval or advanced meter.

Ask your electricity retailer, or the company that runs the poles and wires in your area, for **12 months of interval data in NEM12 format**. Have your bill handy: you will usually need the meter number on it, called the NMI.

These are some places to start. They were checked in December 2026.

| Where | Company | What it offers |
|---|---|---|
| ACT | [Evoenergy](https://www.evoenergy.com.au/Your-Energy/Electricity-Meters/Request-meter-data) | Request form, up to two years. Choose NEM12/CSV, not PDF |
| NSW | [Ausgrid](https://www.ausgrid.com.au/your-energy-use/your-meter-and-supply/access-your-meter-data) | Request form, up to two years |
| NSW | [Endeavour Energy](https://www.endeavourenergy.com.au/for-your-home/energy-use-and-bills/your-meter) | A link to request your data |
| NSW | [Essential Energy](https://www.essentialenergy.com.au/partners/meter-data-requests) | Request form for interval data in NEM12 |
| SA | [SA Power Networks](https://customer.portal.sapowernetworks.com.au/meterdata/) | Online portal |
| Tasmania | [Aurora Energy](https://www.auroraenergy.com.au/faqs/aurora/can-i-access-my-energy-data-if-i-dont-have-aurora) | Usage report on request, free four times a year. Ask for the interval data as a CSV or NEM12 file |
| Victoria | [CitiPower and Powercor](https://myenergy.powercor.com.au) | Online portal |
| Victoria | [Jemena](https://www.jemena.com.au/electricity/existing-connections/usage-and-costs/) | Online portal with CSV download |
| Victoria | [United Energy](https://myenergy.ue.com.au) | Online portal |
| WA | [Synergy](https://www.synergy.net.au/Global/interval-data) | CSV export in My Account. Export the half-hourly readings |

We could not see past the portals' login pages. If you cannot find a download, ask for the file.

## Privacy

Your meter file is processed in your browser. It is not uploaded or stored, and closing or reloading the page clears everything you entered. There are no cookies, analytics or adverts.

You do not have to take our word for it: the page has a content security policy that tells your browser to block it from making connections to send data. You can read it at the top of [`site/index.html`](site/index.html).

The page is hosted on GitHub Pages, and GitHub [logs the IP address of each visitor](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages).

## How it works

For each meter reading, the simulator:

1. stores solar you would have sent to the grid, up to the battery's capacity and power limit
2. uses stored power in place of power you bought, after losses
3. works out the bill with and without the battery at the rates you entered.

It also counts the small amount of power the battery uses itself, all day and night.

If your rates vary by time of day it tries several ways of running the battery, including two that charge from the grid, and uses the one that saves most over the warranty. For charging from the grid it can show a range: from always filling up while power is cheapest to buying only what a perfect forecast says is worth it. The verdict uses the first, more cautious end. A real battery could still do worse than that, and one run in another way could save more than either. It then scales the savings to a typical year and works them out again for each later year, with a battery that holds a little less each time. The total over the warranty is compared with the price.

Payback and savings over the warranty go on past your data. They are what would happen if this use and these rates repeated every year, with the battery wearing as assumed. The tool does not predict how your use or your rates will change.

It will not give an answer if too much data is missing, and it says when an answer is doubtful.

The full rules are in the [calculation method](docs/METHOD.md).

### Assumptions you can change

| Assumption | Starting value | For comparison |
|---|---|---|
| Round-trip efficiency: the share of stored power you get back | 88% | The Australian energy market operator, AEMO, [assumes 90%](https://www.aemo.com.au/-/media/files/stakeholder_consultation/consultations/nem-consultations/2025/draft-2026-fau/aemo-2025-distributed-pv-and-batteries-vpp-forecast-report.pdf) (section 4.3.7). Tesla [lists 89%](https://energylibrary.tesla.com/docs/Public/EnergyStorage/Powerwall/3/Datasheet/en-au/Powerwall-3-Datasheet-AU-EN.pdf) for a new Powerwall 3 at 25°C, for solar stored and then used in the home at 3.3 kW, not for charging from the grid |
| Wear: how much less the battery holds each year | 2.5% | AEMO assumes capacity falls 1.8% a year (same report). [Measurements of 21 home batteries in Germany](https://www.nature.com/articles/s41560-024-01620-9) found about 2 to 3 percentage points a year on average |
| Power the battery uses itself, all day and night | 20 W | [Lab tests of 21 home battery systems in Germany](https://solar.htw-berlin.de/wp-content/uploads/HTW-Energy-Storage-Inspection-2025.pdf) (slides 57 and 58) averaged 15 W when empty and 4 W when full, and the highest drew 64 W when empty. That leaves out the battery's own electronics, which makers put at [about 8 W on average](https://solar.htw-berlin.de/wp-content/uploads/HTW-Stromspeicher-Inspektion-2023.pdf) (page 24, in German) |
| Kept for blackouts: the share of the battery that is never used from day to day | 0% | Some batteries come set to keep a share. Tesla's US setup guide [gives a default of 20%](https://energylibrary.tesla.com/docs/Public/EnergyStorage/Powerwall/3/DeviceSetupGuide/en-us/GUID-F003AB89-8B7C-435F-88F4-67C6E7F8EFDB.html) for a Powerwall 3 |

The starting values are our assumptions, not facts about your battery. If your quote gives an efficiency, use that. No source we found gives 20 W: it is a little above the plain average of the tests, because they leave out the battery's own electronics.

The simulator also assumes that your future usage, solar and rates will be like the past.

## What it leaves out

Any of these could change the answer:

- demand charges, which are based on your highest use in a short time
- rates that rise or fall once you use a certain amount
- plans that follow the wholesale price
- feed-in rates that vary by time of day
- payments for joining a virtual power plant
- quotes that include new solar panels
- warranties that end early after a set amount of use, unless you enter that limit with the quote
- separately metered circuits, such as off-peak hot water
- price rises
- interest or other returns you could have earned on the purchase price, or interest on money borrowed to buy the battery
- any value after the warranty ends
- what backup power in a blackout is worth to you
- lower efficiency when a battery supplies only a little power at a time, which matters most for large systems
- short peaks inside each reading, which the meter does not show. Use can go above the battery's power limit for a short time, and the rest then comes from the grid, so savings may be overstated, especially with a low power limit.

## Known limits

- It reads one meter file at a time, for one home.
- A month of the year with less than 7 days of data is estimated from the months on either side. With two or more months like that there is no answer.
- If a meter was replaced partway through a day, that day is usually left out.
- If the time between readings changes partway through a day and rows are also missing, some of that day's readings can be left out or put at the wrong time.
- When clocks go back, an hour happens twice. If a file has lost one of the two rows for the same time, a reading can be left out or land in the wrong hour.
- Cells that include a unit, such as `1 kWh`, cannot be read. Remove the unit first.
- Hourly files in Lord Howe Island local time cannot be converted if they cross a clock change, because clocks there move by half an hour.

**Browsers:** this release supports Google Chrome and Microsoft Edge on a computer. Others, such as Safari and Firefox, may work but have not been tested.

If something looks wrong, please [open an issue](https://github.com/Japh/home-battery-simulator/issues). Do not attach your meter file: issues are public, and it shows when you are home.

## Development

The page is plain HTML, CSS and JavaScript modules. It has no dependencies and no build step. You need Node 22 or later to run the tests, and nothing needs installing:

    npm test

Results must not depend on the computer's time zone, so also run:

    TZ=America/New_York npm test

To use the page locally, serve `site/` with any web server, such as this one, and open <http://127.0.0.1:8000>:

    python3 -m http.server 8000 --bind 127.0.0.1 --directory site

Opening `index.html` as a file does not work, because browsers only load modules from a server.

| Folder | What is in it |
|---|---|
| `site/` | Everything that is published |
| `site/js/` | File readers, converter and calculations, which do not use the page |
| `site/js/page/` | The page itself: screens, forms, wording and charts |
| `docs/METHOD.md` | The calculation method, which the code and tests follow |
| `test/` | Tests, using invented data |
| `.github/` | Testing and publishing |

GitHub Actions runs the tests on every push and pull request. When they pass on `main`, it checks that the package holds only the files in `site/`, then publishes it to GitHub Pages. A new style sheet or type of file in `site/` must be added to the list in `.github/check-published.sh`.

Please never put real meter data in the repository, including in tests and issues.

## Licence

[MIT](LICENSE). The fonts are Bricolage Grotesque and Figtree, under the [SIL Open Font License](site/fonts/OFL.txt).
