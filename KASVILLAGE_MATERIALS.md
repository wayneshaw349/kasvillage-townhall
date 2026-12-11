# KasVillage materials - realistic surfaces from code

No image files. Every surface is a small recipe; the same recipe makes the same pixels on every phone.
Each material is a full set: colour, bumps (normal), roughness/shine, shadowing (AO), and height. Everything tiles.

## Quick start
```js
import { kvMaterial, kvMaterialToThree, kvSkyEnvironment } from './kasvillage_materials';
scene.environment = kvSkyEnvironment(THREE);              // something for wet stone, glass and metal to reflect
const wall = kvMaterialToThree(THREE, kvMaterial('castle_stone', { seed: 7, age: 0.8 }), { repeat: 4 });
mesh.material = wall;
mesh.geometry.setAttribute('uv2', mesh.geometry.attributes.uv); // shadowing map (three r128)
```

## Presets
Streets: cobble_street, puddled_cobble, asphalt_street, sidewalk, curb_stone, gutter, drain_cover, dirt_road
Houses: red_brick, old_brick, plaster_wall, timber_wall, roof_clay, roof_slate, window_glass, wood_shutters, door_step
Castles: castle_stone, castle_wall_aged, castle_floor, castle_door, iron
Rooms: wood_floor, dark_wood_floor, tile_floor, marble_floor, plaster_ceiling, woven_rug, linen, wallpaper_damask, wallpaper_stripes
Nature: rock_cliff, granite, grass_field, forest_floor, sand_beach, oak_bark, pine_bark, pond_water
Weapons: forged_steel, damascus_steel, bronze, gold, silver, leather_grip, iron
Tableware: glazed_ceramic, porcelain, terracotta, pewter, wooden_bowl, silver
Furniture: oak_furniture, walnut_furniture, painted_wood, velvet, tufted_velvet, leather_chair, wicker, linen
Ground blends: grass_to_dirt, dirt_to_cobble, grass_to_cobble, forest_path, mossy_rock

## Knobs (any material)
`seed` new layout, same style · `age` 0..1 new to ancient (sets wear, grime, moss, weeds) · `wear` · `grime` · `moss` ·
`wet` rain darkening and shine · `puddles` water in the low spots (needs wet) · `weeds` grass in the gaps ·
`stains` drip streaks · `soot` smoke blackening · `palette` your own colours · `size` 128/256/512/1024

## Your own rule set
```js
kvMaterial({ type: 'bricks', palette: ['#5a2a1e', '#7d3d2a', '#9a5236'], mortarColor: '#a89c86',
             params: { rows: 12, cols: 3, mortar: 0.015 }, age: 0.6, wet: 0.5, puddles: 0.3 })
```
Types: bricks, blocks, cobble, tiles, planks, roof_tiles, slate, plaster, concrete, asphalt, marble, rock, dirt, grass, sand,
bark, water, metal, curb, gutter, drain, step, glass, shutters, studded_door, ceiling, rug, fabric, wallpaper,
steel, polished, leather, ceramic, wood, velvet, wicker.

## Loading
Generate once when the game loads. 256 px takes about 0.1-0.5 s per material, 512 px about four times that.
```js
const mats = await kvMaterialsAsync(['cobble_street', 'red_brick'], { size: kvMaterialSizeFor(screen.width, devicePixelRatio), onProgress: (d, t) => bar(d / t) });
```
Blend two surfaces with a natural edge: `kvMaterialMix(a, b, { amount: 0.5, scale: 3 })`.

## Rocks and sculpted shapes (no good UVs)
```js
rock.geometry = kvBoxProjectUV(THREE, rock.geometry, 0.5);   // each face takes the texture from the side it faces
```

## Things that move
```js
const flow = kvFlow(waterMaterial, { speed: [0.02, 0.05] });           // rivers, lava, fog
const flicker = kvFlicker(torchLight, { base: 1.6, amount: 0.35 });    // torches, candles, fireplaces
// in your render loop: flow(dt); flicker(dt);
```

## Save as an image file
```js
const png = kvMaterialPNG(kvMaterial('red_brick'), 'albedo');   // also 'normal', 'orm', 'height' - a real .png file (Uint8Array)
const url = kvMaterialPNGDataURL(kvMaterial('red_brick'), 'normal');
```
Use these in Unity, Godot or Blender: albedo = Base Color, normal = Normal (OpenGL), orm = R occlusion / G roughness / B metallic.
