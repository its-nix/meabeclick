"""Render the homepage's math still and motion frames with Blender 5.1.

Run Blender with --background --python math-hero-render.py -- DICE_OBJ FRAME_DIR.
Pass --preview after FRAME_DIR to render just the first frame.
The die mesh is dicea_LOD1.obj from Modanung's Low Poly Dice with LODs (CC0 1.0).
Extract the OBJ and dice.mtl together from the author's download:
https://opengameart.org/content/low-poly-dice-with-lods
https://opengameart.org/sites/default/files/dice-obj_2.zip

Encode frame-%04d.png at 20 fps against #f3f3f3 (light) and #242424 (dark).
Use a muted H.264/MP4, yuv420p, CRF 24 and faststart, without a duplicated
end frame. Composite frame-0001.png on the same matte for each WebP still.
"""

import math
from pathlib import Path
import sys

import bpy
from mathutils import Vector


def color(hex_code):
    channels = (int(hex_code[index:index + 2], 16) / 255 for index in (0, 2, 4))
    return tuple(((value + 0.055) / 1.055) ** 2.4 if value > 0.04045 else value / 12.92
                 for value in channels) + (1,)


def material(name, hex_code):
    result = bpy.data.materials.new(name)
    result.diffuse_color = color(hex_code)
    return result


def bevel(obj, width):
    modifier = obj.modifiers.new("Machined edges", "BEVEL")
    modifier.width = width
    modifier.segments = 3
    obj.modifiers.new("Weighted corner normals", "WEIGHTED_NORMAL")


def turntable(name, position, starting_angle, turns):
    pivot = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(pivot)
    pivot.location = position
    pivot.rotation_euler.z = math.radians(starting_angle)
    pivot.keyframe_insert(data_path="rotation_euler", index=2, frame=1)
    pivot.rotation_euler.z += math.tau * turns
    pivot.keyframe_insert(data_path="rotation_euler", index=2, frame=121)
    for curve in pivot.animation_data.action.layers[0].strips[0].channelbags[0].fcurves:
        for keyframe in curve.keyframe_points:
            keyframe.interpolation = "LINEAR"
    return pivot


def mesh(name, vertices, faces, surface, parent):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    data.update()
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.parent = parent
    data.materials.append(surface)
    return obj


def fraction_slice(parent, quadrant, surface):
    start = math.tau * quadrant / 4 + 0.045
    end = math.tau * (quadrant + 1) / 4 - 0.045
    radius = 1.04
    outline = [(0.033 * math.cos((start + end) / 2), 0.033 * math.sin((start + end) / 2))]
    for index in range(25):
        angle = start + (end - start) * index / 24
        outline.append((radius * math.cos(angle), radius * math.sin(angle)))
    bottom = [(x, y, -0.17) for x, y in outline]
    top_z = 0.21 if quadrant != 2 else -0.02
    top = [(x, y, top_z) for x, y in outline]
    count = len(outline)
    faces = [tuple(reversed(range(count))), tuple(range(count, 2 * count))]
    for index in range(count):
        next_index = (index + 1) % count
        faces.append((index, next_index, next_index + count, index + count))
    bevel(mesh(f"Fraction quadrant {quadrant + 1}", bottom + top, faces, surface, parent), 0.033)


def tube(name, points, radius, surface, parent):
    data = bpy.data.curves.new(name, "CURVE")
    data.dimensions = "3D"
    data.bevel_depth = radius
    data.bevel_resolution = 4
    data.use_fill_caps = True
    data.materials.append(surface)
    spline = data.splines.new("POLY")
    spline.points.add(len(points) - 1)
    for point, xyz in zip(spline.points, points):
        point.co = (*xyz, 1)
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.parent = parent


def main():
    source, output, *flags = sys.argv[sys.argv.index("--") + 1:]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.resolution_x = 680
    scene.render.resolution_y = 510
    scene.render.resolution_percentage = 100
    scene.render.fps = 20
    scene.frame_end = 120
    scene.display.render_aa = "8"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.exposure = 0.28
    shading = scene.display.shading
    shading.light = "STUDIO"
    shading.studiolight_rotate_z = math.radians(30)
    shading.color_type = "MATERIAL"
    shading.show_shadows = False
    shading.show_cavity = True
    shading.cavity_type = "BOTH"
    shading.cavity_ridge_factor = 0.85
    shading.curvature_ridge_factor = 0.65
    shading.show_specular_highlight = True

    die_pivot = turntable("Probability · world Z", (-1.52, 0.98, 0.34), -22, -1)
    bpy.ops.wm.obj_import(filepath=source)
    die = bpy.context.selected_objects[0]
    die.name = "Six-sided die by Modanung"
    die.parent = die_pivot
    die.location = (0, 0, 0)
    die.scale *= 1.15 / max(die.dimensions)
    die.rotation_euler.rotate_axis("Y", math.radians(14))
    for surface in die.data.materials:
        surface.diffuse_color = color("f3e5be" if surface.name == "Ivory" else "382b18")

    fraction = turntable("Fractions · world Z", (0.22, 0.12, 0.12), 12, 1)
    cobalt = material("Cobalt enamel", "587ce5")
    steel = material("Unfilled quarter", "a5b4d0")
    for quadrant in range(4):
        fraction_slice(fraction, quadrant, steel if quadrant == 2 else cobalt)

    graph = turntable("Functions · world Z", (1.52, -1.43, 0.25), -27, 1)
    grid = material("Graph axis metal", "8d9cb1")
    mint = material("Sea glass curve", "50bd9a")
    tube("Horizontal axis", [(-0.8, 0, -0.40), (0.8, 0, -0.4)], 0.017, grid, graph)
    tube("Vertical axis", [(0, 0, -0.52), (0, 0, 0.94)], 0.017, grid, graph)
    for step in (-3, -2, -1, 1, 2, 3):
        tick = step / 5
        tube("Horizontal axis mark", [(tick, 0, -0.44), (tick, 0, -0.36)], 0.011, grid, graph)
        tube("Vertical axis mark", [(-0.04, 0, tick), (0.04, 0, tick)], 0.011, grid, graph)
    abscissas = [index / 40 for index in range(-27, 28)]
    tube("Parabola", [(x, -0.045, 2.3 * x * x - 0.32) for x in abscissas], 0.038, mint, graph)

    bpy.ops.object.camera_add(location=(0, -8.5, 10.4))
    camera = bpy.context.object
    camera.rotation_euler = (Vector((0, 0, 0.13)) - camera.location).to_track_quat("-Z", "Y").to_euler()
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 5.42
    scene.camera = camera
    scene.frame_set(1)
    scene.render.filepath = str(Path(output) / ("preview.png" if "--preview" in flags else "frame-"))
    if "--preview" in flags:
        bpy.ops.render.render(write_still=True)
    else:
        bpy.ops.render.render(animation=True)


main()
