# Early Modern Fantasy City Generator 
City generator for early modern period (roughly 1500–1800) equivalent fantasy, inspired by [Watabou’s city generator](https://watabou.github.io/city-generator/), but with early modern shapes, plans, and defences that happened as a result of gunpowder warfare and rise of nations.
Link to [WIP generator](https://vinayplusj.github.io/early-modern-city-generator/)

Procedural generator with deterministic geometry, fortifications, ward generation, and a live browser run. Created in javascript as I am familiar with it through my career in digital analytics. 

Future Plans by Milestone Number
---

### 5 Primary roads (intent + route on mesh)

* Define required connections: gate↔plaza, plaza↔citadel, plaza↔docks (if present).
* Route on `CityMesh`: Use a cost model (water, ditch/glacis, citadel avoidance, slope later).
* Output roads as mesh-referenced paths (edge lists + polyline) for stability.
* Add choice for water location to be Mouth of a river and Confluence of Rivers.
* Bridge generation. River edges remain outside the fortress curtain walls.
* Create Agricultural lands and Biomes beyond the Outer Boundary
* Primary roads extend as splines through Agricultural lands and Biomes

---

### 6 Region partition and extramural classification

* Allocate Classify and style land according to demand for different urban functions
  * Commercial, Wealthy residential, Ordinary residential, Poor residential, Crafts and workshops, Industrial, Educational, Religious, Administrative, Military, Market etc.
* If River mouth vertex has >150 degree angle opposite to the river ray, the 2 wards next to confluence vertex become a Delta with Farmlands.
* * If any angle of River mouth vertex with the river ray is less than 30 degrees, the respective ward becomes a beach.
* Add choices for coast relationship: Bay, Lagoon, Island and Tied Island.
* Explicitly enforce “new town = adjacent wards not on Outer Boundary of city”
* Wards to get larger the farther they are from the Fortress.
* Bridges to be a part of the city Mesh.
* Partition buildable area into regions through seeded growth on face adjacency (multi-source BFS with weights).

---

### 7 Secondary roads per region

* Ability to Zoom into the Map.
* Generate secondary street networks with a pattern library (grid, radial, organic, ribbon along water).
* Patterns consume: region polygon, primary road fragments, and deterministic fields.
* Output as mesh-referenced paths and junction candidates (not free polylines).

---

### 8 Road graph normalisation and block extraction

* Snap, split, and merge all roads into a single planar road graph.
* Extract blocks as interior faces of the planar graph.
* Classify blocks (intra-mural vs extra-mural, water-adjacent, market-adjacent).

---

### 9 Parcel carve (v1 + region-aware refinements)

* Carve parcels inside blocks with stable, deterministic split.
* Enforce frontage to roads where possible.
* Apply region-aware parcel heuristics by kind of Parcel.

---

### 10 Buildings as symbols

* Populate with historically appropriate buildings.
* Place building symbols in parcels with setbacks and basic alignment rules.
* Add landmark symbols (church, arsenal, guildhall, warehouses, slums, Monasteries, palaces, shipyards, Gardens etc.) driven by anchors/parcel/ward.

---

### 11 Labels and styles (v1 + improved placement)

* Add readable labels (districts, gates, landmarks) with collision avoidance.
* Improve label placement through a spine/medial approximation per region for irregular polygons.
* Produce style presets (engineer plan, military map, merchant map etc.) without change of geometry.

---

### 12 Export (SVG/PNG/JSON)

* Export deterministic SVG with layer ids and styles.
* Export versioned JSON schema for mesh + derived layers.
* Export PNG renders (from SVG or direct) with scale bar and legend.

---
