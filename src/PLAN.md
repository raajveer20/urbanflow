# UrbanFlow (PS-22) - Project Plan

## Problem
Traffic changes at one intersection can shift congestion to nearby roads.

## Goal
A browser-based simulation of a network of intersections that coordinates
signals and routes in response to congestion, road closures and emergency
vehicles. It must compare journey time, queue size and emergency vehicle
travel time against fixed-timing signals.

## Tech stack
Vite, vanilla JavaScript, HTML Canvas, Chart.js. No backend.

## Rules for the AI
- Build only the one step I ask for.
- Keep code in separate files: network, vehicles, signals, metrics, dashboard.
- Use a seeded random number generator so both simulations get identical traffic.
- Write CSS in multi-line format, with no blank lines between rules.
- Do not choose colors or themes. Ask me.
- Explain what you changed in simple words.

## Build order
1. Canvas road grid
2. Vehicles moving along roads
3. Fixed signals and queuing
4. Metrics on the fixed baseline
5. Second simulation beside it (same seed)
6. Smart signal controller with neighbor awareness
7. Road closure with rerouting
8. Emergency vehicle with green corridor
9. Dashboard and charts
10. Scripted demo mode
11. Polish, deploy, README

## Design decisions
- No Google Maps. Use a custom 2D top-down canvas view.
- The road network is stored as data (intersections and roads), separate from
  the drawing code, so real OpenStreetMap data can be swapped in later.
- Realistic look: lane markings, sidewalks, zebra crossings, signal heads.
- Vehicles use rotated top-down sprites (car, bus, truck, bike, ambulance),
  not plain squares.
- All colors live in one settings file. Never choose colors without asking me.
- The grid is 3x3 intersections (9 junctions). Grid size is a single setting
  so it can be enlarged later.
- Vehicles are drawn by us as top-down SVG sprites (no downloaded assets).
  All vehicles face right at rotation 0 and are sized relative to lane width.
  Body colors live in settings.js.

## Updated first steps
1a. Realistic road grid built from data
1b. One test vehicle sprite rotating and moving along one road