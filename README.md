# Early Modern Fantasy City Generator 
City generator for early modern period (roughly 1500–1800) equivalent fantasy, inspired by [Watabou’s city generator](https://watabou.github.io/city-generator/), but with early modern shapes, plans, and defences that happened as a result of gunpowder warfare and rise of nations.
Link to [WIP generator](https://vinayplusj.github.io/early-modern-city-generator/)

Procedural generator with deterministic geometry, fortifications, ward generation, and a live browser run. Created in javascript as I am familiar with it through my career in digital analytics. 

Future Plans by Milestone Number
---

### 5 Primary roads (intent + route on mesh)

* Define required connections: gate↔plaza, plaza↔citadel, plaza↔docks (if present)
* Route on `CityMesh`: Use a cost model (water, ditch/glacis, citadel avoidance, slope later)
* Output roads as mesh-referenced paths (edge lists + polyline) for stability
* Add choice for water location to be Mouth of a river and Confluence of Rivers
* Bridge generation. River edges remain outside the fortress curtain walls
* Create Agricultural lands and Biomes beyond the Outer Boundary
* Primary roads extend as splines through Agricultural lands and Biomes

---

### 6 Ward partition and extramural classification

* Introduce City commercial profile as a generation parameter. Provide user Choice of Primary and secondary purpose of City
* * Military headquarters, Government, Manufacture, Education, Religion, Inland trade, Maritime trade, Perishable trade, Non perishable trade, Finance, Mixed
* Classify wards (intra-mural vs extra-mural, water-adjacent, market-adjacent)
* Allocate, Classify and style ward as per demand for different urban functions
* * Commercial, Wealthy residential, Ordinary residential, Poor residential, Crafts and workshops, Industrial, Educational, Religious, Administrative, Military, Market etc
* If River mouth vertex has >150 degree angle opposite to the river ray, the 2 wards next to confluence vertex become a Delta with Farmlands
* * If any angle of River mouth vertex with the river ray is less than 30 degrees, the respective ward becomes a beach
* Add choices for coast relationship: Bay, Lagoon, Island and Tied Island
* Explicitly enforce “new town = adjacent wards not on Outer Boundary of city”
* Wards to get larger the farther they are from the Fortress
* Bridges to be a part of the city Mesh
* Change Biome selector to provide user choice of up to 3 Biomes to combine
* More outworks(ravelins, demilunes, hornworks etc.) to fill vacant space between Fortress and Outer Hull

---

### 7 Block carve and Secondary roads per Ward

* Ability to Zoom into the Map
* Generate secondary street networks with a pattern library (grid, radial, organic, ribbon along water)
* Patterns consume: ward polygon and function, primary road fragments, and deterministic fields
* Snap, split, and merge all roads into a single planar road graph
* Partition buildable area into Blocks as interior faces of the planar graph
* Each block should have street frontage, a suitable area and a shape that can accommodate buildings
* Apply ward-aware block heuristics by kind of block
* Output as mesh-referenced paths and junction candidates (not free polylines)

---

### 8 Buildings as signs

* Populate blocks with historically appropriate buildings (Multi-source Breadth-First Search with weights)
* Place building signs in blocks with setbacks and basic alignment rules
* Add landmark signs (church, arsenal, guildhall, warehouses, slums, Monasteries, palaces, shipyards, Gardens etc.) driven by anchors/block/ward

---

### 9 Labels and styles (v1 + improved placement)

* Add readable labels (districts, gates, landmarks) with collision avoidance
* Improve label placement through a spine/medial approximation per ward for irregular polygons
* Produce style presets (engineer plan, military map, merchant map, engraved map etc.) without change of geometry

---

### 10 Export (SVG/PNG/JSON)

* Export deterministic SVG with layer ids and styles
* Export versioned JSON schema for mesh + derived layers
* Export PNG renders (from SVG or direct) with scale bar and legend
* Export choice: standard SVG, layered SVG, monochrome engraved SVG, PNG and JSON city model

---
