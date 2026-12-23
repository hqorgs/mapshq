# Tile fixtures

`oakland-14-2627-6331.pbf.gz` is tile 14/2627/6331 (downtown Oakland and Lake
Merritt) of the planet build `20261206`, the OpenMapTiles schema, cut down to
its `water`, `transportation` and `transportation_name` layers (raw layer
bytes copied unchanged) and gzipped. Tilequery tests (#168) read it as a real
tile: Lake Merritt is a `water` polygon of class `lake`, and Lakeside Drive is
a named line in `transportation_name`.

`oakland-11-328-791.pbf.gz` is tile 11/328/791 of the same build, the same
way: its `water`, `transportation` and `place` layers. Static map tests (#165)
draw from it.

Data © OpenMapTiles, © OpenStreetMap contributors (ODbL).
