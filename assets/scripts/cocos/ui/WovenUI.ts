import {
  assetManager, Color, Graphics, ImageAsset, Label, Node, Sprite,
  SpriteFrame, Texture2D, UITransform,
} from 'cc';

type IconName = 'back' | 'next' | 'home' | 'list' | 'share' | 'restart' |
  'pause' | 'play' | 'audio' | 'gallery' | 'daily' | 'settings' | 'hint' | 'save';

const paths: Record<IconName, number[][]> = {
  back: [[9, 0, -9, 0, -3, 6], [-9, 0, -3, -6]],
  next: [[-9, 0, 9, 0, 3, 6], [9, 0, 3, -6]],
  home: [[-10, 1, 0, 10, 10, 1], [-7, 3, -7, -9, -2, -9, -2, -3, 2, -3, 2, -9, 7, -9, 7, 3]],
  list: [[-9, 9, -2, 9, -2, 2, -9, 2, -9, 9], [2, 9, 9, 9, 9, 2, 2, 2, 2, 9], [-9, -2, -2, -2, -2, -9, -9, -9, -9, -2], [2, -2, 9, -2, 9, -9, 2, -9, 2, -2]],
  share: [[-6, 3, -9, 3, -9, -9, 9, -9, 9, 3, 6, 3], [0, -3, 0, 11, -5, 6], [0, 11, 5, 6]],
  restart: [[-8, 5, -3, 9, 4, 9, 9, 4, 9, -4, 4, -9, -4, -9, -9, -4], [-8, 10, -8, 4, -2, 4]],
  pause: [[-4, 9, -4, -9], [4, 9, 4, -9]],
  play: [[-5, 9, 8, 0, -5, -9, -5, 9]],
  audio: [[-9, 4, -5, 4, 1, 9, 1, -9, -5, -4, -9, -4, -9, 4], [5, 5, 8, 2, 8, -2, 5, -5]],
  gallery: [[-10, 8, 10, 8, 10, -8, -10, -8, -10, 8], [-9, -4, -4, 1, 0, -3, 5, 3, 9, -1]],
  daily: [[-9, 7, 9, 7, 9, -9, -9, -9, -9, 7], [-9, 2, 9, 2], [-5, 10, -5, 5], [5, 10, 5, 5], [-4, -3, 0, -6, 5, -2]],
  settings: [[-9, 6, 9, 6], [-9, 0, 9, 0], [-9, -6, 9, -6], [-4, 3, -4, 9], [4, -3, 4, 3], [-2, -9, -2, -3]],
  hint: [[-4, -4, -4, -1, -7, 3, -7, 6, -4, 9, 4, 9, 7, 6, 7, 3, 4, -1, 4, -4, -4, -4], [-3, -8, 3, -8]],
  save: [[-9, -3, -9, -9, 9, -9, 9, -3], [0, 10, 0, -3, -5, 2], [0, -3, 5, 2]],
};

export function buttonIcon(
  node: Node | undefined,
  name: IconName,
  hex: string,
  x?: number,
  labelShift = 13
): void {
  if (!node) return;
  const icon = node.getChildByName('ActionIcon') ?? new Node('ActionIcon');
  icon.parent = node;
  icon.layer = node.layer;
  const label = node.getChildByName('Label');
  const labelWidth = label?.getComponent(Label)?.string.length ?? 0;
  icon.setPosition(x ?? -Math.min(110, labelWidth * 11 + 12), 0, 0);
  label?.setPosition(labelShift, 0, 0);
  const g = icon.getComponent(Graphics) ?? icon.addComponent(Graphics);
  g.clear();
  g.strokeColor = Color.fromHEX(new Color(), hex);
  g.lineWidth = 2.6;
  for (const path of paths[name]) {
    g.moveTo(path[0], path[1]);
    for (let i = 2; i < path.length; i += 2) g.lineTo(path[i], path[i + 1]);
  }
  g.stroke();
}

export function createTapestrySprite(parent: Node, size: number): Sprite {
  const artwork = new Node('TapestryArtwork');
  artwork.parent = parent;
  artwork.layer = parent.layer;
  artwork.addComponent(UITransform).setContentSize(size, size);
  const sprite = artwork.addComponent(Sprite);
  sprite.sizeMode = Sprite.SizeMode.CUSTOM;
  return sprite;
}

export function loadTapestrySprite(
  assetPath: string,
  sprite: Sprite,
  alpha: number,
  shouldApply: () => boolean,
  onLoaded?: (image: ImageAsset) => void
): void {
  assetManager.loadBundle('gallery', (err, bundle) => {
    if (err || !bundle || !sprite.isValid || !shouldApply()) return;
    bundle.load(assetPath, ImageAsset, (imageError, image) => {
      if (imageError || !image || !sprite.isValid || !shouldApply()) return;
      const texture = new Texture2D();
      texture.image = image;
      const frame = new SpriteFrame();
      frame.texture = texture;
      sprite.spriteFrame = frame;
      sprite.color = new Color(255, 255, 255, alpha);
      onLoaded?.(image);
    });
  });
}
