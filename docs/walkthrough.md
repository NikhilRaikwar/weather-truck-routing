# Loom walkthrough

Target 7–8 minutes. Record the hosted planner and the repository. Open the hosted app before recording so the free service has time to wake up.

| Time | Show | Talking point |
| --- | --- | --- |
| 0:00–0:45 | Planner and input bar | The driver compares weather risk at the times each truck route passes through each location. |
| 0:45–2:00 | Dallas → Denver, default departure, 38,000 lb, 25 mi | Generate three routes and read the recommendation box. Explain the four ordered criteria using the live result. |
| 2:00–3:15 | Route comparison and checkpoint popup | Change the selected route and open a checkpoint. Compare its ETA to the UTC forecast hour used by the backend. Point out sustained wind, rain, snow and its risk level. |
| 3:15–4:15 | Corridor and browser Network panel | Move the slider across its 0–48h range. The forecast raster and timestamp update locally. The trip recommendation remains based on checkpoint ETAs. |
| 4:15–5:45 | `backend/planner/providers.py`, `planning.py`, `risk.py` | Explain maneuver timing, midpoint mile ownership, the strict 30,000/40,000 lb overrides and route eligibility. |
| 5:45–6:45 | Backend tests and browser | Show the tests passing. Use the 45 mph/load boundary test if the live forecast does not include Severe winds. |
| 6:45–7:30 | Hosted app and README | Show the two links. Explain why a trip can have fewer available truck routes and how the UI displays missing forecast coverage. |

After recording, verify that the Loom share link opens without an account. Submit the GitHub URL, the hosted app URL and the Loom URL through the assessment question in Ena's message.
