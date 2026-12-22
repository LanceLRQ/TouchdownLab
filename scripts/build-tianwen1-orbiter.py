"""天问一号环绕器 · 器舱分离构型。米制，Blender +Z 指向主喷口，-Z 为对接端。
blender -b --factory-startup -P scripts/build-tianwen1-orbiter.py [-- /path/to/orbiter.blend]
"""
import sys
from pathlib import Path
from math import atan2, cos, sin, pi, tau

import bpy
from mathutils import Matrix, Vector

if not bpy.app.background:
    raise RuntimeError("请用 Blender 后台独立进程生成模型")
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
output = Path(__file__).resolve().parents[1] / 'public/models/tianwen1-orbiter.glb'


def material(name, rgb, metal, rough):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*rgb, 1)
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = mat.diffuse_color
    bsdf.inputs['Metallic'].default_value = metal
    bsdf.inputs['Roughness'].default_value = rough
    return mat


foil = material('TW1_MLI', (.93, .48, .087), .69, .43)
gold = material('Fasteners', (.93, .52, .13), .64, .31)
alloy = material('Titanium', (.58, .62, .68), .74, .34)
white = material('Ceramic', (.92, .91, .84), .18, .53)
dish = material('Reflector', (.78, .805, .84), .62, .29)
bell = material('Nozzle', (.115, .09, .081), .74, .42)
carbon = material('Graphite', (.036, .041, .05), .4, .57)
glass = material('Optics', (.013, .06, .097), .57, .14)
pv = material('TW1_Solar', (.018, .05, .14), .36, .26)
red = material('Flag', (.86, .019, .012), .03, .54)
z = Vector((0, 0, 1))
identity = Matrix.Identity(4)


# 同一机构内按面分配材质，保留独立可编辑的翼板、天线和推进组件。
class Part:
    def __init__(self, name):
        self.name = name
        self.vertices, self.faces, self.surfaces = [], [], []

    def add(self, mat, points, polygons, transform, smooth=False):
        base = len(self.vertices)
        self.vertices.extend(transform @ Vector(v) for v in points)
        for face in polygons:
            self.faces.append(tuple(base + i for i in face))
            self.surfaces.append((mat, smooth))

    def box(self, mat, center, size, transform=identity):
        a, b, c = (s / 2 for s in size)
        corners = [(x, y, h) for h in (-c, c) for x, y in [(-a,-b), (a,-b), (a,b), (-a,b)]]
        faces = [(3,2,1,0), (4,5,6,7), (0,1,5,4), (1,2,6,5), (2,3,7,6), (3,0,4,7)]
        self.add(mat, corners, faces, transform @ Matrix.Translation(center))

    def lathe(self, mat, profile, transform=identity, n=32, smooth=True):
        # 轮廓从下到上；轴线端点收为单顶点。
        points, faces, last = [], [], []
        for r, h in profile:
            start = len(points)
            ring = [start + i if r else start for i in range(n)]
            points.extend((r * cos(tau*i/n), r * sin(tau*i/n), h) for i in range(n if r else 1))
            if last:
                for i in range(n):
                    faces.append(tuple(dict.fromkeys([last[i-1], last[i], ring[i], ring[i-1]])))
            last = ring
        self.add(mat, points, faces, transform, smooth)

    def rod(self, mat, a, b, radius, transform=identity, n=8):
        axis = Vector(b) - Vector(a)
        pose = transform @ Matrix.Translation(a) @ z.rotation_difference(axis.normalized()).to_matrix().to_4x4()
        self.lathe(mat, [(0,0), (radius,0), (radius,axis.length), (0,axis.length)], pose, n, False)

    def finish(self):
        mesh = bpy.data.meshes.new(self.name)
        mesh.from_pydata(self.vertices, [], self.faces)
        slots = list(dict.fromkeys(m for m, _ in self.surfaces))
        for mat in slots:
            mesh.materials.append(mat)
        uv = mesh.uv_layers.new()
        for face, (mat, smooth) in zip(mesh.polygons, self.surfaces):
            face.material_index = slots.index(mat)
            face.use_smooth = smooth
            if mat in (pv, foil):
                for i, texel in zip(face.loop_indices, ((0,0),(1,0),(1,1),(0,1))):
                    uv.data[i].uv = texel
        obj = bpy.data.objects.new(self.name, mesh)
        scene.collection.objects.link(obj)
        return obj


def azimuth(angle, radius, h=0):
    return Matrix.Rotation(angle, 4, 'Z') @ Matrix.Translation((radius,0,h))


# 六面外舱、隔热毯压边、侧板热控百叶与姿控喷口。尺寸由影像估算。
body = Part('TW1_Bus')
hexagon = Matrix.Rotation(pi/6, 4, 'Z')
body.lathe(foil, [(0,-.78), (1.38,-.78), (1.38,.78), (0,.78)], hexagon, 6, False)
for h in (-.78,.78):
    body.lathe(alloy, [(1.386,h-.023),(1.386,h+.023)], hexagon, 6, False)
for i in range(6):
    side = azimuth(i*pi/3, 1.195)
    body.rod(gold, (0,.68,-.794), (0,.68,.794), .026, side)
    for h in (-.68,.66):
        body.box(gold, (.008,0,h), (.015,1.34,.021), side)
        for k in range(-2,3):
            body.rod(alloy, (.01,k*.29,h), (.025,k*.29,h), .016, side)
    body.box(carbon, (.032,.34,.13), (.066,.39,.54), side)
    for j in range(9):
        body.box(white, (.071,.34,-.10+j*.057), (.033,.357,.037), side)
    body.box(foil, (.025,-.375,-.22), (.06,.4,.35), side)
    for h in (-.61,.59):
        socket = side @ Matrix.Translation((.039,-.485,h))
        body.box(white, (0,0,0), (.13,.16,.16), socket)
        body.lathe(bell, [(.021,0),(.024,.047),(.051,.117),(.044,.117),(.016,.038),(0,.038)],
                   socket @ Matrix.Translation((.062,0,0)) @ Matrix.Rotation(pi/2,4,'Y'), 14)
body.finish()

# 对接环中央留出弹伞筒与盖板的净空。
ring = Part('TW1_Adapter')
ring.lathe(alloy, [(.445,-1.215),(.49,-1.215),(.49,-1.18),(.64,-.81),(.655,-.78),
                   (.595,-.78),(.445,-1.17),(.445,-1.215)], n=64)
for i in range(16):
    p = azimuth(i*tau/16,0)
    ring.rod(gold, (.498,0,-1.177), (.658,0,-.79), .023, p)
    ring.box(carbon, (.51,0,-1.163), (.055,.065,.053), p)
ring.finish()

# 推进舱端面可见的贮箱封头、安装圈、输送管线和主发动机。
deck = Part('TW1_Propulsion')
deck.lathe(foil, [(0,.79),(1.155,.79),(1.155,.83),(0,.83)], n=64)
deck.lathe(alloy, [(1.13,.827),(1.15,.844),(1.17,.827)], n=64)
for i in range(4):
    at = azimuth((i+.5)*pi/2,.695,.83)
    deck.lathe(alloy, [(.426*cos(a*pi/24),.42*sin(a*pi/24)) for a in range(12)] + [(0,.42)], at)
    deck.lathe(gold, [(.428,0),(.437,.026),(.433,.051)], at)
    deck.rod(alloy, (0,0,.40),(0,0,.461),.041,at,12)
    deck.rod(alloy, (0,0,.45),(-.408,0,.45),.012,at)
    deck.rod(alloy, (-.408,0,.45),(-.534,0,.14),.012,at)
deck.finish()
engine = Part('TW1_3000N')
engine.lathe(alloy, [(.19,.815),(.19,.907),(.13,.933),(.106,.992)])
engine.lathe(bell, [(.11,.98),(.112,1.038),(.146,1.106),(.237,1.261),(.328,1.44),
                    (.315,1.44),(.221,1.265),(.128,1.11),(.096,1.034),(0,1.034)], n=48)
for r,h in ((.123,1.012),(.148,1.098),(.23,1.24),(.327,1.432)):
    engine.lathe(alloy, [(r-.012,h-.008),(r+.003,h-.008),(r+.003,h+.008),(r-.012,h+.008)], n=48)
engine.finish()

# 银色定向天线，口径 2.5 m。背面的径向筋与前面的馈源支撑分开布置。
antenna = Part('TW1_HGA')
gimbal = Matrix.Translation((0,-1.77,.19)) @ Matrix.Rotation(1.29,4,'X')
antenna.rod(alloy,(0,-1.19,.04),(0,-1.78,.19),.124,n=20)
antenna.rod(carbon,(-.24,-1.57,.13),(.24,-1.57,.13),.137,n=20)
for s in (-1,1):
    antenna.rod(white,(.2*s,-1.57,.13),(.42*s,-1.69,.32),.041)
bowl = [(1.25*i/18,.365*(i/18)**2) for i in range(19)]
antenna.lathe(dish, [(r,h-.026) for r,h in bowl] + bowl[::-1], gimbal, 64)
antenna.lathe(alloy, [(1.25,.327),(1.262,.351),(1.255,.367),(1.235,.367)],gimbal,64)
for i in range(12):
    arm = gimbal @ azimuth(i*tau/12,0)
    for j in (0,6,12):
        a,b = bowl[j],bowl[j+6]
        antenna.rod(alloy,(a[0],0,a[1]-.043),(b[0],0,b[1]-.043),.021,arm)
    if i%4 == 0:
        antenna.rod(carbon,(1.115,0,.289),(.049,0,.968),.014,arm)
antenna.lathe(white, [(.107,.82),(.075,.96),(.087,1.04),(0,1.04)],gimbal)
antenna.rod(gold,(0,0,0),(0,0,.90),.039,gimbal)
antenna.finish()

# 光学载荷、测控天线及尚未展开的磁强计伸杆。
payload = Part('TW1_Payload')
payload.box(foil,(0,1.325,-.07),(.70,.34,1.014))
payload.lathe(carbon, [(.232,0),(.232,.35),(.255,.52),(.214,.52),(.214,.39),(0,.39)],
              Matrix.Translation((0,1.29,-.05)) @ Matrix.Rotation(-pi/2,4,'X'))
payload.rod(glass, (0,1.675,-.05),(0,1.702,-.05),.205,n=32)
for x in (-.46,.46):
    payload.box(white,(x,1.133,.475),(.19,.246,.182))
    payload.rod(carbon,(x,1.24,.475),(x,1.39,.475),.064,n=16)
    payload.rod(glass,(x,1.385,.475),(x,1.397,.475),.048,n=16)
for j in range(3):
    payload.rod(gold,(-.66,1.44,.56+j*.052),(.57,1.44,.56+j*.052),.019)
for x in (-.54,.51):
    payload.box(alloy,(x,1.333,.618),(.08,.264,.17))
payload.finish()

# 双翼各三板，外框、铰链、供电母线和背部纵筋。太阳电池细栅在运行时叠加。
drive = bpy.data.objects.new('TW1_Wings', None)
scene.collection.objects.link(drive)
drive.location.z = .035
drive.rotation_euler.x = .85
for s, label in ((-1,'L'),(1,'R')):
    root = Part('TW1_Yoke_' + label)
    root.rod(carbon,(1.17*s,0,0),(1.45*s,0,0),.133,n=20)
    root.rod(alloy,(1.31*s,0,0),(1.52*s,0,0),.102,n=20)
    for k in (-1,1):
        root.rod(white,(1.46*s,.056*k,0),(1.87*s,.71*k,0),.027)
        root.rod(alloy,(1.46*s,.056*k,0),(1.87*s,.14*k,0),.017)
        root.rod(gold,(1.21*s,0,-.09),(1.86*s,.09*k,-.036),.016)
    root.finish().parent = drive
    for j in range(3):
        panel = Part('TW1_Array_' + label + str(j+1))
        p = Matrix.Translation((s*(2.635+j*1.6),0,0))
        panel.box(carbon,(0,0,0),(1.556,1.76,.046),p)
        panel.box(pv,(0,0,.023),(1.526,1.72,.006),p)
        for k in (-1,1):
            panel.box(alloy,(k*.777,0,0),(.023,1.78,.061),p)
            panel.box(alloy,(0,k*.883,0),(1.565,.023,.059),p)
            panel.box(gold,(0,k*.094,.029),(1.536,.014,.006),p)
            panel.box(alloy,(0,k*.075,-.033),(1.56,.022,.023),p)
            panel.box(white,(-s*.80,k*.625,0),(.093,.12,.082),p)
            for a in (-.45,.45):
                panel.box(gold,(a,k*.52,-.027),(.116,.086,.012),p)
                panel.box(white,(a,k*.52,-.035),(.053,.056,.01),p)
        for i in range(-4,5):
            panel.box(gold,(i*.17,0,-.024),(.009,1.744,.004),p)
        panel.finish().parent = drive

flag = Part('TW1_Flag')
plate = azimuth(-pi/3,1.21,.28)
flag.box(red,(.012,-.244,0),(.01,.48,.32),plate)
for x,y,r in [(5,5,3),(10,2,1),(12,4,1),(12,7,1),(10,9,1)]:
    angle = pi/2 if x == 5 else atan2(y-5,5-x)
    star = [(.018, -.484+.016*x, .16-.016*y)]
    for i in range(10):
        a = angle + i*pi/5
        size = r*(.0061 if i%2 else .016)
        star.append((.018,star[0][1]+size*cos(a),star[0][2]+size*sin(a)))
    flag.add(gold, star, [(0,i+1,(i+1)%10+1) for i in range(10)],plate)
flag.finish()

bpy.ops.export_scene.gltf(filepath=str(output), export_format='GLB', export_yup=True,
                          export_cameras=False, export_lights=False, export_animations=False)

# 在 Blender 源文件里也可预览电池细栅与隔热毯褶皱，GLB 使用引擎共享贴图。
if '--' in sys.argv:
    tree = pv.node_tree
    cells = tree.nodes.new('ShaderNodeTexBrick')
    cells.offset = 0
    cells.inputs['Color1'].default_value = (.009,.022,.081,1)
    cells.inputs['Color2'].default_value = (.016,.041,.14,1)
    cells.inputs['Mortar'].default_value = (.19,.21,.27,1)
    cells.inputs['Scale'].default_value = 8
    cells.inputs['Mortar Size'].default_value = .007
    cells.inputs['Row Height'].default_value = .45
    tree.links.new(tree.nodes.new('ShaderNodeTexCoord').outputs['UV'], cells.inputs['Vector'])
    tree.links.new(cells.outputs['Color'], tree.nodes.get('Principled BSDF').inputs['Base Color'])
    tree = foil.node_tree
    noise = tree.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 18
    noise.inputs['Detail'].default_value = 3
    bump = tree.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = .62
    bump.inputs['Distance'].default_value = .084
    tree.links.new(noise.outputs['Fac'],bump.inputs['Height'])
    tree.links.new(bump.outputs['Normal'],tree.nodes.get('Principled BSDF').inputs['Normal'])
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(Path(sys.argv[sys.argv.index('--')+1]).resolve()), compress=True)
