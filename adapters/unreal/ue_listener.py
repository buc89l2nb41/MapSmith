# MapSmith -> Unreal 5.4 importer. Runs inside the editor (Python Editor Script Plugin).
# Started by adapters/unreal/push.mjs with:  -EnablePlugins=PythonScriptPlugin,EditorScriptingUtilities -ExecCmds="py <this file>"
# It polls <Project>/Saved/MapSmith/jobs/*.job.json on the editor tick, so the editor stays responsive and
# shader compiles can finish between steps. Each job writes <id>.result.json next to it.
#
# A job fills an existing landscape (made by the PromptEditor plugin's create_landscape, edit layers off):
#   heightmap.png (16-bit) and splat.png (RGBA) -> textures -> unlit decode materials -> RGBA32f render targets
#   -> LandscapeImportHeightmapFromRenderTarget / LandscapeImportWeightmapFromRenderTarget.
# Render-target pixels are read back and compared to values the job lists, so a half-compiled material never gets imported.
import json, os, glob, time, traceback
import unreal

SAVED = unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_saved_dir())
ROOT = os.path.join(SAVED, 'MapSmith')
JOBS = os.path.join(ROOT, 'jobs')
os.makedirs(JOBS, exist_ok=True)
HEART = os.path.join(ROOT, 'listener.json')
ATS = unreal.AssetToolsHelpers.get_asset_tools()
MEL = unreal.MaterialEditingLibrary
EAS = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
UES = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)
state = {'gen': None, 'path': None, 'job': None, 'last': 0.0, 'log': [], 't0': 0.0}


def log(msg):
    unreal.log('[MapSmith] ' + msg)
    state['log'].append('%.2fs %s' % (time.time() - state['t0'], msg))


def world():
    return UES.get_editor_world()


def find_landscape(label):
    for a in EAS.get_all_level_actors():
        if isinstance(a, unreal.LandscapeProxy) and a.get_actor_label() == label:
            return a
    return None


def import_texture(src, dest, name, gray16):
    task = unreal.AssetImportTask()
    task.set_editor_property('filename', src)
    task.set_editor_property('destination_path', dest)
    task.set_editor_property('destination_name', name)
    task.set_editor_property('automated', True)
    task.set_editor_property('replace_existing', True)
    task.set_editor_property('save', False)
    ATS.import_asset_tasks([task])
    tex = unreal.load_asset(dest + '/' + name)
    if tex is None:
        raise RuntimeError('texture import failed: ' + src)
    tex.set_editor_property('srgb', False)
    tex.set_editor_property('compression_settings', unreal.TextureCompressionSettings.TC_GRAYSCALE if gray16 else unreal.TextureCompressionSettings.TC_VECTOR_DISPLACEMENTMAP)
    tex.set_editor_property('filter', unreal.TextureFilter.TF_NEAREST)
    tex.set_editor_property('mip_gen_settings', unreal.TextureMipGenSettings.TMGS_NO_MIPMAPS)
    tex.set_editor_property('never_stream', True)
    return tex


def decode_material(dest, name, tex, gray, mask, scale, offset):
    path = dest + '/' + name
    if unreal.EditorAssetLibrary.does_asset_exist(path):
        unreal.EditorAssetLibrary.delete_asset(path)
    m = ATS.create_asset(name, dest, unreal.Material, unreal.MaterialFactoryNew())
    m.set_editor_property('shading_model', unreal.MaterialShadingModel.MSM_UNLIT)
    ts = MEL.create_material_expression(m, unreal.MaterialExpressionTextureSample, -900, 0)
    ts.set_editor_property('texture', tex)
    ts.set_editor_property('sampler_type', unreal.MaterialSamplerType.SAMPLERTYPE_LINEAR_GRAYSCALE if gray else unreal.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR)
    if mask is None:  # straight copy of RGB (8-bit height bytes)
        links = [MEL.connect_material_property(ts, 'RGB', unreal.MaterialProperty.MP_EMISSIVE_COLOR)]
        MEL.recompile_material(m)
        log('material %s links %s' % (name, links))
        return m
    c = MEL.create_material_expression(m, unreal.MaterialExpressionConstant4Vector, -900, 300)
    c.set_editor_property('constant', unreal.LinearColor(*mask))
    d = MEL.create_material_expression(m, unreal.MaterialExpressionDotProduct, -600, 0)
    links = [MEL.connect_material_expressions(ts, 'RGBA', d, 'A'), MEL.connect_material_expressions(c, '', d, 'B')]
    mul = MEL.create_material_expression(m, unreal.MaterialExpressionMultiply, -400, 0)
    mul.set_editor_property('const_b', scale)
    links.append(MEL.connect_material_expressions(d, '', mul, 'A'))
    add = MEL.create_material_expression(m, unreal.MaterialExpressionAdd, -200, 0)
    add.set_editor_property('const_b', offset)
    links.append(MEL.connect_material_expressions(mul, '', add, 'A'))
    links.append(MEL.connect_material_property(add, '', unreal.MaterialProperty.MP_EMISSIVE_COLOR))
    MEL.recompile_material(m)
    log('material %s links %s' % (name, links))
    return m


def draw_until(rt, mat, samples, read, tol, label, max_tries=400):
    """Draw mat into rt until the listed pixels match (shaders may still be compiling)."""
    for k in range(max_tries):
        unreal.RenderingLibrary.clear_render_target2d(world(), rt, unreal.LinearColor(0, 0, 0, 0))
        unreal.RenderingLibrary.draw_material_to_render_target(world(), rt, mat)
        yield
        worst = 0.0
        first = None
        for x, y, want in samples:
            raw = unreal.RenderingLibrary.read_render_target_raw_pixel(world(), rt, x, y, False)
            got = read(raw)
            if first is None:
                first = (want, raw)
            worst = max(worst, abs(got - want))
        if worst <= tol:
            log('%s render target matches after %d tries (worst %.3f)' % (label, k + 1, worst))
            return
        if k % 40 == 0:
            st = MEL.get_statistics(mat)
            log('%s waiting for shader (worst diff %.3f, pixel shader instructions %s, first sample want %s read %s)' % (label, worst, getattr(st, 'num_pixel_shader_instructions', '?'), first[0], first[1]))
    raise RuntimeError('%s render target never matched expected values' % label)


def trace_z(x, y):
    start = unreal.Vector(x, y, 1000000.0)
    end = unreal.Vector(x, y, -1000000.0)
    hit = unreal.SystemLibrary.line_trace_single(world(), start, end, unreal.TraceTypeQuery.TRACE_TYPE_QUERY1, False, [], unreal.DrawDebugTrace.NONE, True)
    if isinstance(hit, tuple):
        hit = next((h for h in hit if isinstance(h, unreal.HitResult)), None)
    if hit is None:
        return None
    t = hit.to_tuple()
    if not t[0]:
        return None
    return t[4].z  # location


def import_glb(path, dest):
    task = unreal.AssetImportTask()
    task.set_editor_property('filename', path)
    task.set_editor_property('destination_path', dest)
    task.set_editor_property('automated', True)
    task.set_editor_property('replace_existing', True)
    task.set_editor_property('save', False)
    ATS.import_asset_tasks([task])
    return [unreal.load_asset(p) for p in (task.get_editor_property('imported_object_paths') or [])]


def add_component(actor, cls):
    """Add an instance component to a placed actor (AddComponentByClass is not exposed to Python in 5.4)."""
    sds = unreal.get_engine_subsystem(unreal.SubobjectDataSubsystem)
    handles = sds.k2_gather_subobject_data_for_instance(actor)
    params = unreal.AddNewSubobjectParams(parent_handle=handles[0], new_class=cls, blueprint_context=None)
    r = sds.add_new_subobject(params)
    handle, fail = r if isinstance(r, tuple) else (r, None)
    if fail is not None and str(fail):
        raise RuntimeError('add component failed: %s' % fail)
    data = unreal.SubobjectDataBlueprintFunctionLibrary.get_data(handle)
    comp = unreal.SubobjectDataBlueprintFunctionLibrary.get_object(data)
    if comp is None:
        raise RuntimeError('add component returned nothing')
    return comp


def spawn(cls, loc, rot=None, label=None):
    a = EAS.spawn_actor_from_class(cls, loc, rot or unreal.Rotator(0, 0, 0))
    if label:
        a.set_actor_label(label)
    return a


def run(job):
    t_start = time.time()
    timings = {}
    lap = [time.time()]

    def mark(k):
        now = time.time()
        timings[k] = round((now - lap[0]) * 1000)
        lap[0] = now

    name, label, src = job['name'], job['label'], job['dir']
    dest = '/Game/MapSmith/' + name
    ue = job['unreal']
    land = find_landscape(label)
    if land is None:
        raise RuntimeError('landscape not found: ' + label)
    # transform: centre of map at world origin, 0 m at world Z 0
    loc = ue['location_cm']
    land.set_actor_location(unreal.Vector(loc[0], loc[1], loc[2]), False, False)
    land.set_actor_scale3d(unreal.Vector(ue['scaleXY_cm'], ue['scaleXY_cm'], ue['scaleZ']))
    log('landscape %s placed, scale z %.4f' % (label, ue['scaleZ']))
    mark('place')

    htex = import_texture(os.path.join(src, 'heightmap_rg.png'), dest, 'T_' + name + '_HeightRG', False)
    stex = import_texture(os.path.join(src, 'splat.png'), dest, 'T_' + name + '_Splat', False)
    log('textures imported %s / %s' % (htex.get_editor_property('compression_settings'), stex.get_editor_property('compression_settings')))
    mark('textures')
    yield

    res = job['res']
    hm = decode_material(dest, 'M_' + name + '_DecodeH', htex, False, None, 1.0, 0.0)  # copy R = high byte, G = low byte
    layers = job['layers']
    wms = [decode_material(dest, 'M_' + name + '_DecodeW%d' % k, stex, False, tuple(1 if j == k else 0 for j in range(4)), 1.0, 0.0) for k in range(len(layers))]
    rt8 = unreal.RenderingLibrary.create_render_target2d(world(), res, res, unreal.TextureRenderTargetFormat.RTF_RGBA8, unreal.LinearColor(0, 0, 0, 0), False, False)
    mark('materials')

    # heights: RGBA8 target, the importer reads (R << 8) | G
    yield from draw_until(rt8, hm, job['samples']['height'], lambda c: round(c.r) * 256 + round(c.g), 0.5, 'height')  # raw 0..255 bytes
    mark('height_rt')
    ok = land.landscape_import_heightmap_from_render_target(rt8, True)
    if not ok:
        raise RuntimeError('LandscapeImportHeightmapFromRenderTarget returned false')
    log('heightmap imported')
    mark('height_import')
    yield

    for k, layer in enumerate(layers):
        samples = [[x, y, w[k]] for x, y, w in job['samples']['weight']]
        yield from draw_until(rt8, wms[k], samples, lambda c: round(c.r), 0.5, 'weight ' + layer)  # raw bytes
        if not land.landscape_import_weightmap_from_render_target(rt8, layer):
            raise RuntimeError('weightmap import failed for ' + layer)
    log('weightmaps imported: ' + ', '.join(layers))
    mark('weights')
    yield

    for a in EAS.get_all_level_actors():
        if a.get_actor_label().startswith('MS_' + name + '_'):
            EAS.destroy_actor(a)

    # places (village, tower, ...): few meshes, merged in world space (pois.glb)
    pois = [m for m in import_glb(os.path.join(src, 'pois.glb'), dest + '/Places') if isinstance(m, unreal.StaticMesh)]
    for m in pois:
        a = spawn(unreal.StaticMeshActor, unreal.Vector(0, 0, 0), label='MS_%s_%s' % (name, m.get_name()))
        a.static_mesh_component.set_static_mesh(m)
        a.set_folder_path('MapSmith/' + name)

    # props: one mesh per type at the origin (prop_kit.glb), placed with one HISM component per type
    kit = [m for m in import_glb(os.path.join(src, 'prop_kit.glb'), dest + '/Props') if isinstance(m, unreal.StaticMesh)]
    hism = {}
    groups = [(t, it, False) for t, it in job['instances'].items()] + [(t, it, True) for t, it in job.get('detail', {}).items()]
    for ptype, items, is_detail in groups:
        mesh = next((m for m in kit if m.get_name().lower().endswith(ptype)), None)
        if mesh is None:
            raise RuntimeError('prop mesh not found for %s in %s' % (ptype, [m.get_name() for m in kit]))
        holder = spawn(unreal.StaticMeshActor, unreal.Vector(0, 0, 0), label='MS_%s_%s' % (name, ptype))
        holder.set_folder_path('MapSmith/' + name)
        comp = add_component(holder, unreal.HierarchicalInstancedStaticMeshComponent)
        comp.set_static_mesh(mesh)
        if is_detail:  # grass and flowers: no shadows, fade out with distance
            comp.set_editor_property('cast_shadow', False)
            c0, c1 = job.get('detailCull_cm', [6000, 12000])
            comp.set_cull_distances(int(c0), int(c1))
        xf = [unreal.Transform(unreal.Vector(x, y, z), unreal.Rotator(0, 0, yaw), unreal.Vector(sc, sc, sc)) for x, y, z, yaw, sc in items]
        comp.add_instances(xf, False, False, False)
        hism[ptype] = {'instances': comp.get_instance_count(), 'expected': len(items), 'mesh': mesh.get_name()}
        yield
    log('places: %d meshes; props: %s' % (len(pois), ', '.join('%s %d' % (k, v['instances']) for k, v in hism.items())))
    mark('props')

    # lake: one flat plane at the water level (the river is carved but has no water surface in Unreal yet)
    wl = job.get('waterLevel_cm', 0)
    if wl > 0:
        wpath = dest + '/M_' + name + '_Water'
        if not unreal.EditorAssetLibrary.does_asset_exist(wpath):
            wm = ATS.create_asset('M_' + name + '_Water', dest, unreal.Material, unreal.MaterialFactoryNew())
            col = MEL.create_material_expression(wm, unreal.MaterialExpressionConstant3Vector, -400, 0)
            col.set_editor_property('constant', unreal.LinearColor(0.03, 0.16, 0.34, 1))
            rough = MEL.create_material_expression(wm, unreal.MaterialExpressionConstant, -400, 200)
            rough.set_editor_property('r', 0.08)
            MEL.connect_material_property(col, '', unreal.MaterialProperty.MP_BASE_COLOR)
            MEL.connect_material_property(rough, '', unreal.MaterialProperty.MP_ROUGHNESS)
            MEL.recompile_material(wm)
        plane = spawn(unreal.StaticMeshActor, unreal.Vector(0, 0, wl), label='MS_%s_Water' % name)
        plane.static_mesh_component.set_static_mesh(unreal.load_asset('/Engine/BasicShapes/Plane'))
        plane.static_mesh_component.set_material(0, unreal.load_asset(wpath))
        size = 0.9 * job['unreal']['scaleXY_cm'] * (job['res'] - 1) / 100.0  # engine plane is 100 cm wide; stay inside the walls
        plane.set_actor_scale3d(unreal.Vector(size, size, 1))
        plane.set_folder_path('MapSmith/' + name)
        log('water plane at %.0f cm' % wl)
    mark('water')

    # light rig once per level
    labels = {a.get_actor_label() for a in EAS.get_all_level_actors()}
    if 'MS_Sun' not in labels:  # sun roughly behind the main camera so the field is front-lit
        sun = spawn(unreal.DirectionalLight, unreal.Vector(0, 0, 50000), unreal.Rotator(0, -35, -20), 'MS_Sun')
        sun.light_component.set_editor_property('atmosphere_sun_light', True)
        sun.light_component.set_intensity(8.0)
        spawn(unreal.SkyAtmosphere, unreal.Vector(0, 0, 0), label='MS_Sky')
        sky = spawn(unreal.SkyLight, unreal.Vector(0, 0, 20000), label='MS_SkyLight')
        sky.light_component.set_editor_property('real_time_capture', True)
        fog = spawn(unreal.ExponentialHeightFog, unreal.Vector(0, 0, 0), label='MS_Fog')
        fog.component.set_editor_property('fog_density', 0.004)
    mark('lights')
    for _ in range(30):
        yield

    # verify: landscape bounds in world space (push.mjs compares them with the source heightmap)
    origin, extent = land.get_actor_bounds(False)
    bounds = {'zMin_cm': round(origin.z - extent.z, 1), 'zMax_cm': round(origin.z + extent.z, 1), 'sizeX_cm': round(extent.x * 2, 1)}
    log('landscape bounds %s' % bounds)
    mark('verify')

    # screenshots are separate 'shot' jobs from push.mjs: the editor writes a high-res shot on a frame after the job returns
    yield {
        'ok': True, 'name': name, 'landscape': label,
        'components': len(land.get_components_by_class(unreal.LandscapeComponent)),
        'placeMeshes': len(pois), 'hism': hism,
        'bounds': bounds,
        'timingsMs': timings, 'totalMs': round((time.time() - t_start) * 1000),
    }


def run_shot(job):
    """Render one view with a SceneCapture2D into an 8-bit render target and export it as PNG.
    (High-res viewport shots only fire when a background editor happens to redraw, so they are unreliable.)"""
    cam = job['camera']
    loc = unreal.Vector(*cam['loc'])
    rot = unreal.Rotator(cam['rot'][2], cam['rot'][0], cam['rot'][1])
    cap = next((a for a in EAS.get_all_level_actors() if a.get_actor_label() == 'MS_Capture'), None)
    if cap is None:
        cap = spawn(unreal.SceneCapture2D, loc, rot, 'MS_Capture')
    cap.set_actor_location_and_rotation(loc, rot, False, False)
    comp = cap.capture_component2d
    rt = unreal.RenderingLibrary.create_render_target2d(world(), job.get('w', 1600), job.get('h', 900), unreal.TextureRenderTargetFormat.RTF_RGBA8, unreal.LinearColor(0, 0, 0, 1), False, False)
    comp.set_editor_property('texture_target', rt)
    comp.set_editor_property('capture_source', unreal.SceneCaptureSource.SCS_FINAL_COLOR_LDR)
    comp.set_editor_property('capture_every_frame', False)
    comp.set_editor_property('fov_angle', job.get('fov', 60.0))
    t0 = time.time()
    # wait until the picture stops changing: new HISM materials compile their instancing shaders
    # in the background and render black until then. Compare 64 sampled pixels between captures.
    w, h = job.get('w', 1600), job.get('h', 900)
    pts = [(int((i + 0.5) * w / 8), int((j + 0.5) * h / 8)) for i in range(8) for j in range(8)]
    last, stable_since = None, None
    while time.time() - t0 < job.get('maxWait', 90):
        comp.capture_scene()
        yield
        cur = [tuple(round(v) for v in unreal.RenderingLibrary.read_render_target_raw_pixel(world(), rt, x, y, False).to_tuple()[:3]) for x, y in pts]
        if last is None or max(abs(a - b) for p, q in zip(cur, last) for a, b in zip(p, q)) > 6:  # Lumen shimmers a little
            last, stable_since = cur, time.time()
        elif time.time() - stable_since > job.get('settle', 5.0):
            break
        for _ in range(5):
            yield
    folder, fname = os.path.split(job['file'])
    unreal.RenderingLibrary.export_render_target(world(), rt, folder, fname)
    yield {'ok': True, 'file': job['file'], 'ms': round((time.time() - t0) * 1000)}  # ms includes the settle wait


# ---------------------------------------------------------------------------------------------
# 'bundle' job: a MapSmith bake bundle (bundle.json + GLBs) -> new level with static meshes (LOD0..2),
# HISM props, invisible collision meshes, two simple palette materials, lights. No other plugin needed.
# Axis map: glTF import converts axes by itself; which signed permutation it used is found by comparing one
# imported mesh's bounds with bundle.json, and the same map is used for instances, cameras and checks.
import itertools, math

def _norm(n):
    return ''.join(ch for ch in n.lower() if ch.isalnum())


def _candidates():
    out = []
    for xs in (0, 2):  # UE X comes from glTF x or z, UE Y from the other; UE Z is glTF y
        ys = 2 - xs
        for sx, sy in itertools.product((1, -1), (1, -1)):
            out.append({'x': (xs, sx), 'y': (ys, sy)})
    return out


def _map(m, p):
    """glTF metres -> UE cm with axis map m"""
    return [m['x'][1] * p[m['x'][0]] * 100.0, m['y'][1] * p[m['y'][0]] * 100.0, p[1] * 100.0]


def _map_box(m, b):
    a, c = _map(m, b['min']), _map(m, b['max'])
    return [min(a[i], c[i]) for i in range(3)], [max(a[i], c[i]) for i in range(3)]


def _yaw(m, deg):
    t = math.radians(deg)
    ex = _map(m, [1, 0, 0])
    rx = _map(m, [math.cos(t), 0, -math.sin(t)])  # glTF rotation about +Y applied to +X
    return math.degrees(math.atan2(rx[1], rx[0]) - math.atan2(ex[1], ex[0]))


def _mesh_box(mesh):
    bb = mesh.get_bounding_box()
    return [bb.min.x, bb.min.y, bb.min.z], [bb.max.x, bb.max.y, bb.max.z]


def _tris(mesh, lod):
    try:
        return mesh.get_num_triangles(lod)
    except Exception:
        return None


def _palette_materials(dest, tex):
    mats = {}
    for kind in ('Base', 'Glow'):
        path = '%s/M_MS_%s' % (dest, kind)
        if unreal.EditorAssetLibrary.does_asset_exist(path):
            unreal.EditorAssetLibrary.delete_asset(path)
        m = ATS.create_asset('M_MS_' + kind, dest, unreal.Material, unreal.MaterialFactoryNew())
        ts = MEL.create_material_expression(m, unreal.MaterialExpressionTextureSampleParameter2D, -600, 0)
        ts.set_editor_property('parameter_name', 'Palette')
        ts.set_editor_property('texture', tex)
        ts.set_editor_property('sampler_type', unreal.MaterialSamplerType.SAMPLERTYPE_COLOR)
        vc = MEL.create_material_expression(m, unreal.MaterialExpressionVertexColor, -600, 250)
        mul = MEL.create_material_expression(m, unreal.MaterialExpressionMultiply, -300, 100)
        MEL.connect_material_expressions(ts, 'RGB', mul, 'A')
        MEL.connect_material_expressions(vc, '', mul, 'B')
        MEL.connect_material_property(mul, '', unreal.MaterialProperty.MP_BASE_COLOR)
        rough = MEL.create_material_expression(m, unreal.MaterialExpressionConstant, -300, 300)
        rough.set_editor_property('r', 1.0)
        MEL.connect_material_property(rough, '', unreal.MaterialProperty.MP_ROUGHNESS)
        if kind == 'Glow':
            k = MEL.create_material_expression(m, unreal.MaterialExpressionConstant, -300, 400)
            k.set_editor_property('r', 4.0)
            em = MEL.create_material_expression(m, unreal.MaterialExpressionMultiply, -100, 300)
            MEL.connect_material_expressions(mul, '', em, 'A')
            MEL.connect_material_expressions(k, '', em, 'B')
            MEL.connect_material_property(em, '', unreal.MaterialProperty.MP_EMISSIVE_COLOR)
        m.set_editor_property('two_sided', True)
        MEL.recompile_material(m)
        mats[kind] = m
    return mats


def _trace(x, y, z_from, z_to):
    hit = unreal.SystemLibrary.line_trace_single(world(), unreal.Vector(x, y, z_from), unreal.Vector(x, y, z_to), unreal.TraceTypeQuery.TRACE_TYPE_QUERY1, True, [], unreal.DrawDebugTrace.NONE, True)
    if isinstance(hit, tuple):
        hit = next((h for h in hit if isinstance(h, unreal.HitResult)), None)
    if hit is None:
        return None
    t = hit.to_tuple()
    return t[4].z if t[0] else None


# realistic look (job look='real'): Starter Content textures, world-aligned (no UVs needed), per MapSmith material name.
# (texture base name, tile size cm, tint rgb, roughness, two sided)
REAL_LOOK = {
    'grass': ('T_Ground_Grass', 300, (1.0, 1.0, 0.85), 0.95, False),
    'grassBlade': ('T_Ground_Grass', 80, (0.95, 1.05, 0.8), 0.9, True),
    'path': ('T_CobbleStone_Smooth', 200, (1.05, 1.0, 0.95), 0.8, False),
    'pathDark': ('T_Ground_Gravel', 150, (0.8, 0.8, 0.8), 0.95, False),
    'bushLeaf': ('T_Bush', 120, (0.9, 1.0, 0.85), 0.85, True),
    'leaf': ('T_Bush', 160, (1.0, 1.05, 0.85), 0.85, True),
    'needle': ('T_Bush', 120, (0.6, 0.75, 0.65), 0.9, True),
    'trunk': ('T_Wood_Walnut', 120, (0.8, 0.75, 0.7), 0.95, False),
    'bark': ('T_Wood_Walnut', 120, (0.8, 0.75, 0.7), 0.95, False),
    'building': ('T_Concrete_Panels', 800, (1.0, 1.0, 1.05), 0.6, False),
    'buildingDark': ('T_Concrete_Panels', 800, (0.8, 0.85, 0.95), 0.6, False),
    'lamp': ('T_Metal_Steel', 100, (0.4, 0.42, 0.45), 0.4, False),
    'stone': ('T_Rock_Slate', 200, (1.0, 1.0, 1.0), 0.9, False),
    'rock': ('T_Rock_Slate', 200, (0.9, 0.9, 0.9), 0.9, False),
}
REAL_FLAT = {'flowerPink': (0.75, 0.12, 0.3), 'flowerYellow': (0.9, 0.7, 0.08)}
TEX_ROOT = '/Game/StarterContent/Textures/'
WAT = '/Engine/Functions/Engine_MaterialFunctions01/Texturing/WorldAlignedTexture'
WAN = '/Engine/Functions/Engine_MaterialFunctions01/Texturing/WorldAlignedNormal'


def _real_material(dest, mat_name):
    path = '%s/Real/M_Real_%s' % (dest, mat_name)
    if unreal.EditorAssetLibrary.does_asset_exist(path):
        unreal.EditorAssetLibrary.delete_asset(path)
    m = ATS.create_asset('M_Real_' + mat_name, dest + '/Real', unreal.Material, unreal.MaterialFactoryNew())
    if mat_name in REAL_FLAT:
        c = MEL.create_material_expression(m, unreal.MaterialExpressionConstant3Vector, -400, 0)
        c.set_editor_property('constant', unreal.LinearColor(*REAL_FLAT[mat_name], 1))
        MEL.connect_material_property(c, '', unreal.MaterialProperty.MP_BASE_COLOR)
        r = MEL.create_material_expression(m, unreal.MaterialExpressionConstant, -400, 200)
        r.set_editor_property('r', 0.7)
        MEL.connect_material_property(r, '', unreal.MaterialProperty.MP_ROUGHNESS)
        m.set_editor_property('two_sided', True)
        MEL.recompile_material(m)
        return m
    tex, size, tint, rough, two = REAL_LOOK[mat_name]
    d = unreal.load_asset(TEX_ROOT + tex + '_D') or unreal.load_asset(TEX_ROOT + tex.replace('Ground_Moss', 'ground_Moss') + '_D')
    n = unreal.load_asset(TEX_ROOT + tex + '_N')
    if d is None:
        raise RuntimeError('texture missing: %s' % tex)
    sz = MEL.create_material_expression(m, unreal.MaterialExpressionConstant3Vector, -900, 200)
    sz.set_editor_property('constant', unreal.LinearColor(size, size, size, 1))
    to = MEL.create_material_expression(m, unreal.MaterialExpressionTextureObject, -900, 0)
    to.set_editor_property('texture', d)
    fc = MEL.create_material_expression(m, unreal.MaterialExpressionMaterialFunctionCall, -600, 0)
    fc.set_material_function(unreal.load_asset(WAT))
    MEL.connect_material_expressions(to, '', fc, 'TextureObject')
    MEL.connect_material_expressions(sz, '', fc, 'TextureSize')
    tn = MEL.create_material_expression(m, unreal.MaterialExpressionConstant3Vector, -600, 250)
    tn.set_editor_property('constant', unreal.LinearColor(*tint, 1))
    mul = MEL.create_material_expression(m, unreal.MaterialExpressionMultiply, -300, 0)
    MEL.connect_material_expressions(fc, 'XYZ Texture', mul, 'A')
    MEL.connect_material_expressions(tn, '', mul, 'B')
    MEL.connect_material_property(mul, '', unreal.MaterialProperty.MP_BASE_COLOR)
    if n is not None:
        ton = MEL.create_material_expression(m, unreal.MaterialExpressionTextureObject, -900, 400)
        ton.set_editor_property('texture', n)
        ton.set_editor_property('sampler_type', unreal.MaterialSamplerType.SAMPLERTYPE_NORMAL)
        fn = MEL.create_material_expression(m, unreal.MaterialExpressionMaterialFunctionCall, -600, 400)
        fn.set_material_function(unreal.load_asset(WAN))
        MEL.connect_material_expressions(ton, '', fn, 'TextureObject')
        MEL.connect_material_expressions(sz, '', fn, 'TextureSize')
        MEL.connect_material_property(fn, 'XYZ Texture', unreal.MaterialProperty.MP_NORMAL)
        m.set_editor_property('tangent_space_normal', False)
    r = MEL.create_material_expression(m, unreal.MaterialExpressionConstant, -300, 300)
    r.set_editor_property('r', rough)
    MEL.connect_material_property(r, '', unreal.MaterialProperty.MP_ROUGHNESS)
    m.set_editor_property('two_sided', two)
    MEL.recompile_material(m)
    return m


def _texture_material(dest, mat_name, png_path, tint=(1.0, 1.0, 1.0)):
    # masked, two-sided material from a bundle texture (leaf cards): colour from RGB, opacity mask from alpha, mesh UV0
    t = unreal.AssetImportTask()
    t.set_editor_property('filename', png_path)
    t.set_editor_property('destination_path', dest + '/Tex')
    t.set_editor_property('destination_name', 'T_' + mat_name)
    t.set_editor_property('automated', True)
    t.set_editor_property('replace_existing', True)
    ATS.import_asset_tasks([t])
    tex = unreal.load_asset('%s/Tex/T_%s' % (dest, mat_name))
    path = '%s/Tex/M_Tex_%s' % (dest, mat_name)
    if unreal.EditorAssetLibrary.does_asset_exist(path):
        unreal.EditorAssetLibrary.delete_asset(path)
    m = ATS.create_asset('M_Tex_' + mat_name, dest + '/Tex', unreal.Material, unreal.MaterialFactoryNew())
    m.set_editor_property('blend_mode', unreal.BlendMode.BLEND_MASKED)
    m.set_editor_property('two_sided', True)
    m.set_editor_property('opacity_mask_clip_value', 0.25)  # far mips average the alpha down; a lower clip keeps distant leaves
    m.set_editor_property('shading_model', unreal.MaterialShadingModel.MSM_TWO_SIDED_FOLIAGE)
    ts = MEL.create_material_expression(m, unreal.MaterialExpressionTextureSample, -500, 0)
    ts.set_editor_property('texture', tex)
    tn = MEL.create_material_expression(m, unreal.MaterialExpressionConstant3Vector, -500, 250)
    tn.set_editor_property('constant', unreal.LinearColor(*tint, 1))
    mul = MEL.create_material_expression(m, unreal.MaterialExpressionMultiply, -250, 0)
    MEL.connect_material_expressions(ts, 'RGB', mul, 'A')
    MEL.connect_material_expressions(tn, '', mul, 'B')
    MEL.connect_material_property(mul, '', unreal.MaterialProperty.MP_BASE_COLOR)
    MEL.connect_material_property(ts, 'A', unreal.MaterialProperty.MP_OPACITY_MASK)
    ss = MEL.create_material_expression(m, unreal.MaterialExpressionConstant3Vector, -250, 350)  # light passing through leaves
    ss.set_editor_property('constant', unreal.LinearColor(0.35, 0.5, 0.12, 1))
    MEL.connect_material_property(ss, '', unreal.MaterialProperty.MP_SUBSURFACE_COLOR)
    r = MEL.create_material_expression(m, unreal.MaterialExpressionConstant, -250, 200)
    r.set_editor_property('r', 0.8)
    MEL.connect_material_property(r, '', unreal.MaterialProperty.MP_ROUGHNESS)
    MEL.recompile_material(m)
    return m


def run_bundle(job):
    t_start = time.time()
    timings = {}
    lap = [time.time()]

    def mark(k):
        timings[k] = round((time.time() - lap[0]) * 1000)
        lap[0] = time.time()

    src = job['dir']
    with open(os.path.join(src, 'bundle.json'), encoding='utf-8') as f:
        B = json.load(f)
    with open(os.path.join(src, 'instances.json'), encoding='utf-8') as f:
        INST = json.load(f)['instances']
    name = B['name']
    dest = '/Game/MapSmith/' + name
    yield

    # level: a fresh empty one the first time, then reuse it and clear our actors
    level_path = dest + '/L_' + name
    cur = world().get_path_name()
    if not cur.startswith(level_path):
        les = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
        if unreal.EditorAssetLibrary.does_asset_exist(level_path):
            les.load_level(level_path)
        else:
            les.new_level(level_path)
        for _ in range(10):
            yield
    for a in EAS.get_all_level_actors():
        if a.get_actor_label().startswith('MS_'):
            EAS.destroy_actor(a)
    # imported meshes from an earlier run would make the importer rename new ones (name1, name2...)
    for sub in ['LOD%d' % l for l in range(len(B['files']['lods']))] + ['Props', 'Collision']:
        if unreal.EditorAssetLibrary.does_directory_exist(dest + '/' + sub):
            unreal.EditorAssetLibrary.delete_directory(dest + '/' + sub)
    yield
    log('level %s' % world().get_path_name())
    mark('level')

    # palette texture + two materials
    ptask = unreal.AssetImportTask()
    ptask.set_editor_property('filename', os.path.join(src, 'palette.png'))
    ptask.set_editor_property('destination_path', dest)
    ptask.set_editor_property('destination_name', 'T_' + name + '_Palette')
    ptask.set_editor_property('automated', True)
    ptask.set_editor_property('replace_existing', True)
    ATS.import_asset_tasks([ptask])
    tex = unreal.load_asset(dest + '/T_' + name + '_Palette')
    tex.set_editor_property('filter', unreal.TextureFilter.TF_NEAREST)
    tex.set_editor_property('compression_settings', unreal.TextureCompressionSettings.TC_EDITOR_ICON)
    tex.set_editor_property('mip_gen_settings', unreal.TextureMipGenSettings.TMGS_NO_MIPMAPS)
    mats = _palette_materials(dest, tex)
    real = {}
    if job.get('look') == 'real':
        for k in list(REAL_LOOK) + list(REAL_FLAT):
            real[k] = _real_material(dest, k)
        log('real look: %d materials' % len(real))
    for k, mdef in B.get('materials', {}).items():  # textured cards (leaves) win over palette and look materials
        if mdef.get('texture'):
            real[k] = _texture_material(dest, k, os.path.join(src, mdef['texture']), (1.15, 1.25, 1.0) if job.get('look') == 'real' else (1.0, 1.0, 1.0))
    mark('materials')
    yield

    # static meshes per LOD file
    lods = []
    for l, lf in enumerate(B['files']['lods']):
        ms = [m for m in import_glb(os.path.join(src, lf['file']), '%s/LOD%d' % (dest, l)) if isinstance(m, unreal.StaticMesh)]
        lods.append(ms)
        yield
    mark('import_static')

    def find(meshes, nm):
        k = _norm(nm)
        return next((m for m in meshes if _norm(m.get_name()).endswith(k)), None)

    # axis map: the candidate whose mapped bounds fit every imported static mesh best (one symmetric mesh is not enough)
    pairs = []
    for st in B['statics']:
        mm = find(lods[0], st['name'])
        if mm is None:
            raise RuntimeError('mesh %s not found among %s' % (st['name'], [m.get_name() for m in lods[0]]))
        pairs.append((st, _mesh_box(mm)))
    scored = []
    for c in _candidates():
        err = 0.0
        for st, got in pairs:
            lo, hi = _map_box(c, st['bounds_m'])
            err = max(err, max(max(abs(lo[i] - got[0][i]), abs(hi[i] - got[1][i])) for i in range(3)))
        scored.append((err, c))
    scored.sort(key=lambda t: t[0])
    best_err, best = scored[0]
    axis = {'UE_X': ('+' if best['x'][1] > 0 else '-') + 'xyz'[best['x'][0]], 'UE_Y': ('+' if best['y'][1] > 0 else '-') + 'xyz'[best['y'][0]], 'UE_Z': '+y', 'meshes': len(pairs), 'errCm': round(best_err, 2), 'nextBestErrCm': round(scored[1][0], 2)}
    log('axis map %s' % axis)
    mark('axis')

    sme = unreal.get_editor_subsystem(unreal.StaticMeshEditorSubsystem)
    statics = {}
    for s in B['statics']:
        m0 = find(lods[0], s['name'])
        if m0 is None:
            raise RuntimeError('static mesh %s missing' % s['name'])
        for l in range(1, len(lods)):
            ml = find(lods[l], s['name'])
            if ml is not None:
                sme.set_lod_from_static_mesh(m0, l, ml, 0, True)
                try: sme.set_lod_material_slot(m0, 0, l, 0)  # every LOD section uses slot 0 (the material set below)
                except Exception: pass
        try:
            sme.set_lod_screen_sizes(m0, [1.0, 0.35, 0.12][:len(lods)])
        except Exception:
            pass
        m0.set_material(0, real.get(s['mat']) or mats['Glow' if s['glow'] else 'Base'])
        a = spawn(unreal.StaticMeshActor, unreal.Vector(0, 0, 0), label='MS_%s_%s' % (name, _norm(s['name'])))
        a.static_mesh_component.set_static_mesh(m0)
        a.static_mesh_component.set_collision_profile_name('NoCollision')
        a.set_folder_path('MapSmith/%s/Static' % name)
        statics[s['name']] = {'lods': sme.get_lod_count(m0), 'tris': [_tris(m0, l) for l in range(sme.get_lod_count(m0))], 'expected': s['trisPerLod']}
        yield
    mark('statics')

    # props: one HISM per (asset#variant, material) mesh
    kit = [m for m in import_glb(os.path.join(src, B['files']['props']), dest + '/Props') if isinstance(m, unreal.StaticMesh)]
    glow = {k for k, v in B['materials'].items() if v.get('glow')}
    hism, n_inst = {}, 0
    for g in INST:
        xf = [unreal.Transform(unreal.Vector(*_map(best, t['pos_m'])), unreal.Rotator(0, 0, _yaw(best, t['yaw_deg'])), unreal.Vector(t['scale'], t['scale'], t['scale'])) for t in g['transforms']]
        for mesh_name in g['meshes']['lod0']:
            base = mesh_name.rsplit(':lod', 1)[0]
            m0 = find(kit, mesh_name)
            if m0 is None:
                raise RuntimeError('prop mesh %s missing' % mesh_name)
            for l in range(1, len(B['files']['lods'])):
                ml = find(kit, '%s:lod%d' % (base, l))
                if ml is not None:
                    sme.set_lod_from_static_mesh(m0, l, ml, 0, True)
                    try: sme.set_lod_material_slot(m0, 0, l, 0)
                    except Exception: pass
            mat = base.split(':')[1]
            m0.set_material(0, real.get(mat) or mats['Glow' if mat in glow else 'Base'])
            holder = spawn(unreal.StaticMeshActor, unreal.Vector(0, 0, 0), label='MS_%s_%s' % (name, _norm(base)))
            holder.set_folder_path('MapSmith/%s/Props' % name)
            holder.static_mesh_component.set_collision_profile_name('NoCollision')
            comp = add_component(holder, unreal.HierarchicalInstancedStaticMeshComponent)
            comp.set_static_mesh(m0)
            comp.set_collision_profile_name('NoCollision')
            comp.add_instances(xf, False, False, False)
            hism[base] = {'instances': comp.get_instance_count(), 'expected': len(xf)}
        n_inst += len(xf)
        yield
    mark('props')

    # collision: invisible, complex-as-simple, blocks everything
    coll = {}
    for m in import_glb(os.path.join(src, B['files']['collision']), dest + '/Collision'):
        if not isinstance(m, unreal.StaticMesh):
            continue
        bs = m.get_editor_property('body_setup')
        bs.set_editor_property('collision_trace_flag', unreal.CollisionTraceFlag.CTF_USE_COMPLEX_AS_SIMPLE)
        a = spawn(unreal.StaticMeshActor, unreal.Vector(0, 0, 0), label='MS_%s_%s' % (name, _norm(m.get_name())))
        a.static_mesh_component.set_static_mesh(m)
        a.static_mesh_component.set_collision_profile_name('BlockAll')
        a.static_mesh_component.set_visibility(False)
        a.set_actor_hidden_in_game(True)
        a.set_folder_path('MapSmith/%s/Collision' % name)
        coll[m.get_name()] = _tris(m, 0)
    mark('collision')

    # light rig
    sun = spawn(unreal.DirectionalLight, unreal.Vector(0, 0, 50000), unreal.Rotator(0, -50, -135), 'MS_Sun')  # from the hero camera's side
    sun.light_component.set_editor_property('atmosphere_sun_light', True)
    sun.light_component.set_intensity(6.0)
    sun.light_component.set_light_color(unreal.LinearColor(1.0, 0.78, 0.6, 1))
    real_look = job.get('look') == 'real'
    if real_look:
        sun.set_actor_rotation(unreal.Rotator(0, -38, 125), False)
        sun.light_component.set_intensity(9.0)
        sun.light_component.set_light_color(unreal.LinearColor(1.0, 0.95, 0.88, 1))
        try:
            spawn(unreal.VolumetricCloud, unreal.Vector(0, 0, 0), label='MS_Clouds')
        except Exception as e:
            log('clouds: %s' % e)
    fill = spawn(unreal.DirectionalLight, unreal.Vector(0, 0, 50000), unreal.Rotator(0, -30, 45), 'MS_Fill')  # opposite side, no shadows: check shots only
    fill.light_component.set_intensity(0.0 if real_look else 2.0)
    fill.light_component.set_editor_property('cast_shadows', False)
    fill.light_component.set_light_color(unreal.LinearColor(0.75, 0.6, 0.65, 1))
    spawn(unreal.SkyAtmosphere, unreal.Vector(0, 0, -20000), label='MS_Sky')
    sky = spawn(unreal.SkyLight, unreal.Vector(0, 0, 20000), label='MS_SkyLight')
    sky.light_component.set_editor_property('real_time_capture', True)
    sky.light_component.set_intensity(3.0)
    # lava light like the MapSmith view (view only; a game sets its own lighting)
    lava = next((m for m in json.load(open(os.path.join(src, B['files']['markers']), encoding='utf-8'))['markers'] if m['name'] == 'lava_surface'), None)
    if lava:
        lp = _map(best, lava['pos_m'])
        pl = spawn(unreal.PointLight, unreal.Vector(lp[0], lp[1], lp[2] + 300), label='MS_LavaLight')
        pl.point_light_component.set_intensity(400000.0)
        pl.point_light_component.set_attenuation_radius(lava.get('radius_m', 12) * 100 * 4)
        pl.point_light_component.set_light_color(unreal.LinearColor(1.0, 0.45, 0.15, 1))
    fog = spawn(unreal.ExponentialHeightFog, unreal.Vector(0, 0, -3000), label='MS_Fog')
    fog.component.set_editor_property('fog_density', 0.002 if real_look else 0.01)
    fog.component.set_editor_property('fog_inscattering_luminance', unreal.LinearColor(0.55, 0.65, 0.8, 1) if real_look else unreal.LinearColor(0.9, 0.45, 0.25, 1))
    for _ in range(60):
        yield
    mark('lights')

    # checks: bounds of the static actors, standing points traced against collision only
    lo, hi = [1e18] * 3, [-1e18] * 3
    for a in EAS.get_all_level_actors():
        if a.get_folder_path() and str(a.get_folder_path()).endswith(name + '/Static'):
            o, e = a.get_actor_bounds(False)
            for i, (c, x) in enumerate(zip((o.x, o.y, o.z), (e.x, e.y, e.z))):
                lo[i] = min(lo[i], c - x)
                hi[i] = max(hi[i], c + x)
    elo, ehi = _map_box(best, B['expect']['staticBounds_m'])
    bounds = {'ue_cm': [[round(v, 1) for v in lo], [round(v, 1) for v in hi]], 'expected_cm': [[round(v, 1) for v in elo], [round(v, 1) for v in ehi]], 'maxErrCm': round(max(max(abs(lo[i] - elo[i]), abs(hi[i] - ehi[i])) for i in range(3)), 2)}
    # static meshes compile in the background (UE5) and get collision only when done: retry misses for up to 60 s
    stand = [{'at_m': p, 'expected_cm': round(_map(best, p)[2], 1), 'hit_cm': None} for p in B['expect']['standSamples_m']]
    t_wait = time.time()
    while True:
        for st in stand:
            if st['hit_cm'] is None:
                u = _map(best, st['at_m'])
                z = _trace(u[0], u[1], u[2] + 200.0, u[2] - 200.0)
                st['hit_cm'] = None if z is None else round(z, 1)
        if all(st['hit_cm'] is not None for st in stand) or time.time() - t_wait > 60:
            break
        for _ in range(20):
            yield
    standing_wait_ms = round((time.time() - t_wait) * 1000)
    hits = [s for s in stand if s['hit_cm'] is not None]
    dev = max([abs(s['hit_cm'] - s['expected_cm']) for s in hits] or [0])
    standing = {'samples': len(stand), 'hits': len(hits), 'maxDevCm': round(dev, 1), 'toleranceCm': B['expect']['standTolerance_m'] * 100, 'misses': [s['at_m'] for s in stand if s['hit_cm'] is None][:8], 'waitMs': standing_wait_ms}
    log('bounds err %.1f cm, standing %d/%d max dev %.1f cm' % (bounds['maxErrCm'], len(hits), len(stand), dev))
    mark('verify')
    saved = unreal.EditorAssetLibrary.save_directory(dest, True, True)
    les = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    saved = les.save_current_level() and saved
    mark('save')
    yield {
        'ok': True, 'name': name, 'level': level_path, 'axis': axis,
        'staticActors': len(statics), 'statics': statics,
        'hismGroups': len(hism), 'instances': sum(v['instances'] for v in hism.values()) // max(1, 1), 'instancePositions': n_inst, 'hism': hism,
        'collision': coll, 'bounds': bounds, 'standing': standing, 'saved': bool(saved),
        'timingsMs': timings, 'totalMs': round((time.time() - t_start) * 1000),
    }


def finish(result):
    p = state['path']
    out = p.replace('.running.json', '.result.json')
    result['log'] = state['log']
    with open(out, 'w', encoding='utf-8') as f:
        json.dump(result, f, indent=2)
    unreal.log('[MapSmith] job done -> ' + out)
    state['gen'] = None


def tick(dt):
    # asset imports pump editor ticks while they run; never step the job from inside itself
    if state.get('inside'):
        return
    state['inside'] = True
    try:
        _tick(dt)
    finally:
        state['inside'] = False


def _tick(dt):
    now = time.time()
    if now - state['last'] > 1.0:
        state['last'] = now
        try:
            with open(HEART, 'w') as f:
                json.dump({'t': now, 'busy': state['gen'] is not None, 'project': unreal.Paths.get_project_file_path(), 'mtime': getattr(unreal, '_mapsmith_mtime', 0)}, f)
        except Exception:
            pass
        if state['gen'] is None:
            for p in sorted(glob.glob(os.path.join(JOBS, '*.job.json'))):
                run_path = p.replace('.job.json', '.running.json')
                os.replace(p, run_path)
                with open(run_path, encoding='utf-8') as f:
                    job = json.load(f)
                state.update(path=run_path, job=job, log=[], t0=now)
                state['gen'] = run_shot(job) if job.get('kind') == 'shot' else run_bundle(job) if job.get('kind') == 'bundle' else run(job)
                log('job %s started' % os.path.basename(p))
                break
    if state['gen'] is not None:
        try:
            r = next(state['gen'])
            if isinstance(r, dict):
                finish(r)
        except StopIteration:
            finish({'ok': False, 'error': 'job ended without a result'})
        except Exception as e:
            finish({'ok': False, 'error': str(e), 'trace': traceback.format_exc()})


# Hot reload: the registered callback always calls the latest tick; when this file changes on disk
# (and no job is running) it is executed again, so fixes apply without restarting the editor.
THIS = __file__ if '__file__' in globals() else os.path.join(os.path.dirname(JOBS), 'ue_listener.py')
unreal._mapsmith_impl = tick
unreal._mapsmith_state = state


def _outer(dt):
    try:
        st = unreal._mapsmith_state
        if st['gen'] is None and time.time() - st.get('mcheck', 0) > 2:
            st['mcheck'] = time.time()
            m = os.path.getmtime(unreal._mapsmith_file)
            if m != unreal._mapsmith_mtime:
                unreal._mapsmith_mtime = m
                exec(compile(open(unreal._mapsmith_file, encoding='utf-8').read(), unreal._mapsmith_file, 'exec'), {'__file__': unreal._mapsmith_file, '__name__': 'mapsmith_listener'})
                unreal.log('[MapSmith] listener reloaded')
        unreal._mapsmith_impl(dt)
    except Exception as e:
        unreal.log_warning('[MapSmith] tick error: %s' % e)


if not getattr(unreal, '_mapsmith_tick', None):
    unreal._mapsmith_file = THIS
    unreal._mapsmith_mtime = os.path.getmtime(THIS)
    unreal._mapsmith_tick = unreal.register_slate_post_tick_callback(_outer)
    unreal.log('[MapSmith] listener ready, jobs: ' + JOBS)
