# Loom recording script

Aim for **7–8 minutes**. Use the hosted app during the demo. Keep the GitHub repository and the terminal with the tests ready in separate tabs. Open the app a minute before recording to give the free service time to wake up. Record with the browser zoom set so the inputs, map and comparison panel are legible.

## 0:00–0:40 · Introduce the problem

**Show** the hosted planner and its input bar.

> Hi, I’m Nikhil. This is Weather-Aware Truck Routing, a React and Django app for comparing truck routes. A driver enters an origin, destination, departure time, load weight and checkpoint interval. The app estimates when the truck reaches each checkpoint and evaluates the forecast at that time. I’ll show one trip, how the recommendation is calculated, and how the map and forecast slider work.

## 0:40–1:45 · Generate and compare routes

**Show** Dallas, TX → Denver, CO, the default departure, 38,000 lb and the 25-mile interval. Click **Generate Routes**. While loading, point to the input fields. Read the displayed recommendation and its reason once the results arrive.

> I’m using Dallas to Denver with a 38,000-pound load. Departure starts at the next full hour in my browser’s time zone. I’ll sample every 25 miles for the first run. Django requests truck routes from Valhalla and sends the distinct routes back with their distance, travel time and risk metrics. The three options here use real routing and forecast data. This card shows the route recommended for this departure. The logic panel shows the criterion that decided the result. If the routes tie on Severe miles, High miles and average risk, drive time decides.

## 1:45–2:50 · Inspect the map and a checkpoint

**Show** the five risk colors. Click route marker **B** to reveal its map summary, then close it and click a checkpoint dot. The route summary’s **Inspect checkpoint** menu also opens a map popup. Point to ETA, forecast hour, wind, rain, snow and the risk label.

> Each route has a letter on the map. Selecting B highlights that route, and its popup shows its distance, drive time, arrival ETA and weather exposure. These smaller colored points are the checkpoints. This one shows the truck’s ETA and the forecast hour used to evaluate it. The ETA comes from cumulative maneuver times along the route. Django uses the hourly forecast closest to that ETA. The popup shows wind in miles per hour and rain and snow in inches per hour, alongside the resulting risk.

## 2:50–4:05 · Demonstrate the forecast slider

**Show** the heatmap on the main map. Wait for the slider to enable. Open Chrome DevTools **Network**, select **Fetch/XHR**, and clear the list. Move the slider between **+0h**, **+12h**, **+24h** and **+48h**. Keep the map still while doing this. Close DevTools afterward.

> Zero is the selected departure time. The slider shows the weather risk forecast along the whole corridor at each of the next 48 hours. The browser loads 49 hourly snapshots when the route is planned, then redraws the existing map overlay locally while I scrub. The Network panel shows zero forecast requests during these changes. Route risk stays based on each checkpoint’s ETA. In calm weather several hours can look similar, so the timestamp shows exactly which forecast hour is displayed.

## 4:05–5:45 · Explain the risk and ranking

**Show** `backend/planner/risk.py` and `backend/planner/planning.py` on GitHub. Point to `classify`, `recommend` and the checkpoint spans used in `evaluate_route`. Read the comparison criteria in order.

> The classifier takes the highest of the wind, rain and snow bands. The load rules can raise that result. A 55-mile-per-hour wind is No Travel at any load. At 45 miles per hour, a 30,000-pound load stays Severe and a 30,001-pound load becomes No Travel. At 35 miles per hour, the same step happens above 40,000 pounds, from High to Severe. To score a route, each checkpoint owns the road distance out to its neighboring midpoints. This gives us Severe miles, High miles and a distance-weighted average risk. Eligible routes rank by fewest Severe miles, then fewest High miles, then lowest average risk, then shortest drive time. If a route has No Travel exposure or missing forecast data, the driver can still inspect it in the comparison. When every route is ineligible, the app shows that no route qualifies.

## 5:45–6:55 · Prove the edge cases and interval selection

**Show** the terminal output for `python backend/manage.py test planner -v 2` or the successful GitHub Actions run. Return to the app, change **Checkpoints** to **Every 10 mi** and generate again. Point to the increased checkpoint count.

> The tests pin down overlapping threshold boundaries and strict load cutoffs. They also verify that the ranking looks at each criterion in order, even when the faster route has more Severe exposure. This last rerun changes the sample spacing to 10 miles. The checkpoint count increases, and each newly sampled location is evaluated using its own ETA. Drivers can also choose 50 miles for coarser sampling. If Valhalla has fewer than three distinct truck routes for a trip, the planner reports the available count.

## 6:55–7:25 · Close with the deliverables

**Show** the public README with the live link and setup instructions.

> The public repository includes the Django backend, React frontend, automated checks and instructions to run the app locally. The hosted link opens directly to the planner. This completes the walkthrough. Thanks for taking a look.

Before submitting, check that the Loom recording is **5–10 minutes** and the shared link opens in a signed-out window. Upload the GitHub, hosted app and Loom links through the assessment question in Ena’s message.
