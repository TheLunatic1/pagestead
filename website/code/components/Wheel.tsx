import { defineProps, type PropValues } from "@pagestead/sdk";
import { useEffect, useRef, useState } from "react";
import type { Mesh } from "three";

export const props = defineProps({
  label: { type: "text", default: "Templates" },
});

const ITEMS = [
  { id: "store", name: "Store", for: "Shop", pages: 3, object: "store" },
  { id: "agency", name: "Agency", for: "Studio", pages: 4, object: "agency" },
  { id: "restaurant", name: "Restaurant", for: "Food", pages: 3, object: "restaurant" },
  { id: "portfolio", name: "Portfolio", for: "Personal", pages: 3, object: "portfolio" },
  { id: "saas", name: "Product", for: "Software", pages: 2, object: "saas" },
  { id: "blog", name: "Blog", for: "Writing", pages: 3, object: "blog" },
  { id: "docs", name: "Docs", for: "Help", pages: 2, object: "docs" },
  { id: "links", name: "Links", for: "One person", pages: 1, object: "juno" },
];
const STEP = Math.PI / 5;

/**
 * Two wheels that turn as the page is scrolled: the templates on the left, their objects in
 * glass on the right. The words in the middle belong to whichever stands level with them.
 * Without WebGL the words stay, and the page below lists every template.
 */
export default function Wheel({ label = "Templates" }: PropValues<typeof props>) {
  const outer = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [active, setActive] = useState(0);

  useEffect(() => {
    let stopped = false;
    let end = () => {};
    const small = matchMedia("(max-width: 767px)");
    if (small.matches) return;
    void (async () => {
      const T = await import("three");
      const { RoomEnvironment } = await import(
        "three/examples/jsm/environments/RoomEnvironment.js"
      );
      const { RoundedBoxGeometry } = await import(
        "three/examples/jsm/geometries/RoundedBoxGeometry.js"
      );
      const el = canvas.current;
      const section = outer.current;
      if (stopped || !el || !section) return;
      const renderer = new T.WebGLRenderer({ canvas: el, antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      const scene = new T.Scene();
      const room = new T.PMREMGenerator(renderer);
      scene.environment = room.fromScene(new RoomEnvironment(), 0.04).texture;
      const camera = new T.PerspectiveCamera(24, 1, 0.1, 100);
      camera.position.z = 14;
      const loader = new T.TextureLoader();
      const picture = (src: string) => {
        const texture = loader.load(src, () => {
          dirty = true;
        });
        texture.colorSpace = T.SRGBColorSpace;
        texture.anisotropy = 8;
        return texture;
      };
      let dirty = true;

      // A card is a sheet bent a little away from the viewer, with round corners in the picture.
      const sheet = new T.PlaneGeometry(3.3, 1.93, 40, 24);
      const at = sheet.attributes.position!;
      for (let i = 0; i < at.count; i++) {
        const x = at.getX(i) / 1.65;
        const y = at.getY(i) / 0.965;
        at.setZ(i, -0.16 * x * x - 0.05 * y * y);
      }
      const rounded = (texture: ReturnType<typeof picture>) =>
        new T.ShaderMaterial({
          transparent: true,
          uniforms: { map: { value: texture }, size: { value: new T.Vector2(3.3, 1.93) } },
          vertexShader:
            "varying vec2 v; void main(){ v = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
          fragmentShader: `uniform sampler2D map; uniform vec2 size; varying vec2 v;
            void main(){
              vec2 p = abs((v - .5) * size) - size * .5 + .09;
              float d = length(max(p, 0.)) - .09;
              float a = 1. - smoothstep(-fwidth(d), fwidth(d), d);
              vec4 c = texture2D(map, vec2(v.x, 1. - (1. - v.y) * .78));
              gl_FragColor = vec4(c.rgb, a);
              #include <colorspace_fragment>
            }`,
        });
      const glass = new T.MeshPhysicalMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.16,
        roughness: 0.03,
        metalness: 0,
        clearcoat: 1,
        iridescence: 1,
        iridescenceIOR: 1.3,
        iridescenceThicknessRange: [250, 600],
        envMapIntensity: 2.4,
        side: T.DoubleSide,
        depthWrite: false,
      });
      const rim = new T.MeshPhysicalMaterial({
        color: 0x9a9a9a,
        metalness: 1,
        roughness: 0.2,
        envMapIntensity: 0.9,
      });
      const frame = new T.Shape();
      const hole = new T.Path();
      for (const [path, half, r] of [
        [frame, 0.6, 0.1],
        [hole, 0.565, 0.075],
      ] as const) {
        path.moveTo(-half + r, -half);
        path.lineTo(half - r, -half);
        path.absarc(half - r, -half + r, r, -Math.PI / 2, 0, false);
        path.lineTo(half, half - r);
        path.absarc(half - r, half - r, r, 0, Math.PI / 2, false);
        path.lineTo(-half + r, half);
        path.absarc(-half + r, half - r, r, Math.PI / 2, Math.PI, false);
        path.lineTo(-half, -half + r);
        path.absarc(-half + r, -half + r, r, Math.PI, Math.PI * 1.5, false);
      }
      frame.holes.push(hole);
      const frameShape = new T.ExtrudeGeometry(frame, {
        depth: 0.03,
        bevelEnabled: true,
        bevelSize: 0.012,
        bevelThickness: 0.012,
        bevelSegments: 4,
        curveSegments: 16,
      });
      const box = new RoundedBoxGeometry(1.2, 1.2, 0.26, 5, 0.09);
      const face = new T.PlaneGeometry(1.06, 1.06);

      const cards: Mesh[] = [];
      const cubes: InstanceType<typeof T.Group>[] = [];
      ITEMS.forEach((item, index) => {
        const card = new T.Mesh(sheet, rounded(picture(`/uploads/t-${item.id}.webp`)));
        card.userData.index = index;
        cards.push(card);
        scene.add(card);
        const texture = picture(`/uploads/o-${item.object}.webp`);
        const cube = new T.Group();
        const inside = new T.Mesh(face, new T.MeshBasicMaterial({ map: texture }));
        inside.position.z = -0.1;
        const front = new T.Mesh(frameShape, rim);
        front.position.z = 0.11;
        const back = new T.Mesh(frameShape, rim);
        back.position.z = -0.15;
        cube.add(inside, back, new T.Mesh(box, glass), front);
        cube.userData.index = index;
        cubes.push(cube);
        scene.add(cube);
      });

      let half = 1;
      const size = () => {
        const { clientWidth: w, clientHeight: h } = section.firstElementChild as HTMLElement;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        // On a narrow screen it steps back, so that both wheels leave room for the words.
        const reach = Math.tan((camera.fov * Math.PI) / 360) * camera.aspect;
        half = Math.max(4.7, reach * 14);
        camera.position.z = half / reach;
        dirty = true;
      };
      size();
      const watch = new ResizeObserver(size);
      watch.observe(section);

      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      let now = 0;
      let speed = 0;
      let shown = -1;
      const mouse = { x: 0, y: 0 };
      const onMove = (event: PointerEvent) => {
        mouse.x = event.clientX / innerWidth - 0.5;
        mouse.y = event.clientY / innerHeight - 0.5;
        dirty = true;
      };
      addEventListener("pointermove", onMove, { passive: true });
      const pick = new T.Raycaster();
      const onClick = (event: MouseEvent) => {
        const area = el.getBoundingClientRect();
        const point = new T.Vector2(
          ((event.clientX - area.left) / area.width) * 2 - 1,
          1 - ((event.clientY - area.top) / area.height) * 2,
        );
        pick.setFromCamera(point, camera);
        let hit = pick.intersectObjects([...cards, ...cubes])[0]?.object;
        while (hit && hit.userData.index === undefined) hit = hit.parent as Mesh;
        if (hit) go(hit.userData.index as number);
      };
      el.addEventListener("click", onClick);
      const go = (index: number) => {
        const room = section.offsetHeight - innerHeight;
        const top = section.getBoundingClientRect().top + scrollY;
        scrollTo({ top: top + (room * index) / (ITEMS.length - 1), behavior: "smooth" });
      };

      let frameId = 0;
      const tick = () => {
        frameId = requestAnimationFrame(tick);
        const area = section.getBoundingClientRect();
        if (area.bottom < 0 || area.top > innerHeight) return;
        const room = section.offsetHeight - innerHeight;
        const goal = Math.min(1, Math.max(0, -area.top / room)) * (ITEMS.length - 1);
        // It rests a moment at each template instead of gliding past.
        const near = Math.round(goal);
        const eased = near + Math.sign(goal - near) * (Math.abs(goal - near) * 2) ** 2.2 * 0.5;
        speed = calm ? eased - now : speed * 0.72 + (eased - now) * 0.045;
        now += speed;
        if (Math.abs(speed) < 1e-4 && !dirty) return;
        dirty = false;
        const turned = Math.round(now);
        if (turned !== shown) {
          shown = turned;
          setActive(turned);
        }
        const R = 4.7;
        cards.forEach((card, index) => {
          const angle = (index - now) * STEP;
          card.visible = Math.abs(angle) < 1.9;
          card.position.set(2.1 - half - R + Math.cos(angle) * R, -Math.sin(angle) * R, 0);
          card.rotation.set(mouse.y * 0.12, mouse.x * 0.16 + speed, -angle);
        });
        cubes.forEach((cube, index) => {
          const angle = (index - now) * STEP;
          cube.visible = Math.abs(angle) < 1.9;
          cube.position.set(half + 1 - Math.cos(angle) * 4.1, -Math.sin(angle) * 3.9, 0);
          cube.rotation.set(
            mouse.y * 0.5 + angle * 0.2,
            mouse.x * 0.7 - 0.12 + angle * 0.35,
            angle,
          );
        });
        renderer.render(scene, camera);
      };
      tick();
      end = () => {
        cancelAnimationFrame(frameId);
        watch.disconnect();
        removeEventListener("pointermove", onMove);
        el.removeEventListener("click", onClick);
        renderer.dispose();
      };
    })();
    return () => {
      stopped = true;
      end();
    };
  }, []);

  const item = ITEMS[active]!;
  return (
    <section ref={outer} className="wheel" aria-label={label}>
      <div className="wheel-view">
        <canvas ref={canvas} className="wheel-canvas" aria-hidden="true" />
        <div className="wheel-words">
          <p className="wheel-n">
            N°{String(active + 1).padStart(2, "0")} / {String(ITEMS.length).padStart(2, "0")}
          </p>
          <h1 className="wheel-name">{item.name}</h1>
          <p className="wheel-tags">
            <span>{item.for}</span>
            <span>{item.pages === 1 ? "1 page" : `${item.pages} pages`}</span>
          </p>
          <p className="wheel-links">
            <a href={`/try/index.html?template=${item.id}`}>Open in the Studio</a>
            <a href={`#${item.id}`}>Details</a>
          </p>
        </div>
        <a className="wheel-all" href="#all">
          See all
        </a>
      </div>
    </section>
  );
}
