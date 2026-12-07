"use client";

import NextImage from "next/image";
import {
  Check,
  Eye,
  Loader2,
  Move,
  RotateCcw,
  RotateCw,
  Scan,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  type ChangeEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

type RatioKey = "original" | "free" | "square" | "portrait45" | "portrait34" | "landscape169" | "landscape32";
type CropAction = "move" | "pan" | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
type Point = { x: number; y: number };
type CropRect = { x: number; y: number; width: number; height: number };
type QueuedImage = { file: File; url: string };
type Gesture = {
  kind: "crop" | "pan" | "pinch";
  action: CropAction;
  startPoint: Point;
  startCrop: CropRect;
  startPan: Point;
  startZoom: number;
  initialDistance?: number;
  anchor?: Point;
};

const RATIO_OPTIONS: { key: RatioKey; label: string; ratio?: number }[] = [
  { key: "original", label: "Original" },
  { key: "free", label: "Free Crop" },
  { key: "square", label: "1:1 Square", ratio: 1 },
  { key: "portrait45", label: "4:5 Portrait", ratio: 4 / 5 },
  { key: "portrait34", label: "3:4 Portrait", ratio: 3 / 4 },
  { key: "landscape169", label: "16:9 Landscape", ratio: 16 / 9 },
  { key: "landscape32", label: "3:2 Landscape", ratio: 3 / 2 },
];

interface ImageCropInputProps {
  children: ReactNode;
  aspectRatio?: RatioKey;
  disabled?: boolean;
  multiple?: boolean;
  onApply: (file: File) => Promise<void>;
  onFilesSelected?: (files: File[]) => boolean;
}

function rotatedSize(width: number, height: number, rotation: number) {
  const radians = (rotation * Math.PI) / 180;
  return {
    width: Math.abs(Math.cos(radians) * width) + Math.abs(Math.sin(radians) * height),
    height: Math.abs(Math.sin(radians) * width) + Math.abs(Math.cos(radians) * height),
  };
}

function getRatio(key: RatioKey, dimensions: Point, rotation: number, freeAspect: number) {
  const option = RATIO_OPTIONS.find((item) => item.key === key);
  if (key === "original") {
    return rotation % 180 === 0
      ? dimensions.x / dimensions.y
      : dimensions.y / dimensions.x;
  }
  return option?.ratio ?? freeAspect;
}

function getImageBounds(stage: Point, dimensions: Point, rotation: number, zoom: number) {
  const rotated = rotatedSize(dimensions.x, dimensions.y, rotation);
  const fitScale = Math.min(
    Math.max(1, stage.x - 24) / rotated.width,
    Math.max(1, stage.y - 24) / rotated.height
  );
  const scale = fitScale * zoom;
  const width = rotated.width * scale;
  const height = rotated.height * scale;
  return {
    x: (stage.x - width) / 2,
    y: (stage.y - height) / 2,
    width,
    height,
    scale,
  };
}

function getInitialCrop(bounds: CropRect, ratio: number): CropRect {
  if (!Number.isFinite(ratio) || ratio <= 0) return bounds;
  const imageRatio = bounds.width / bounds.height;
  if (Math.abs(imageRatio - ratio) < 0.0001) return bounds;
  if (imageRatio > ratio) {
    const width = bounds.height * ratio;
    return { x: bounds.x + (bounds.width - width) / 2, y: bounds.y, width, height: bounds.height };
  }
  const height = bounds.width / ratio;
  return { x: bounds.x, y: bounds.y + (bounds.height - height) / 2, width: bounds.width, height };
}

function clampRect(rect: CropRect, bounds: CropRect, minSize = 24): CropRect {
  const width = Math.min(bounds.width, Math.max(Math.min(minSize, bounds.width), rect.width));
  const height = Math.min(bounds.height, Math.max(Math.min(minSize, bounds.height), rect.height));
  return {
    x: Math.max(bounds.x, Math.min(rect.x, bounds.x + bounds.width - width)),
    y: Math.max(bounds.y, Math.min(rect.y, bounds.y + bounds.height - height)),
    width,
    height,
  };
}

function resizeCrop(
  original: CropRect,
  action: CropAction,
  delta: Point,
  bounds: CropRect,
  ratio: number | null
): CropRect {
  if (action === "move") {
    return clampRect({ ...original, x: original.x + delta.x, y: original.y + delta.y }, bounds);
  }

  let left = original.x;
  let top = original.y;
  let right = original.x + original.width;
  let bottom = original.y + original.height;
  const west = action.includes("w");
  const east = action.includes("e");
  const north = action.includes("n");
  const south = action.includes("s");
  if (west) left += delta.x;
  if (east) right += delta.x;
  if (north) top += delta.y;
  if (south) bottom += delta.y;
  left = Math.max(bounds.x, Math.min(left, right - 24));
  right = Math.min(bounds.x + bounds.width, Math.max(right, left + 24));
  top = Math.max(bounds.y, Math.min(top, bottom - 24));
  bottom = Math.min(bounds.y + bounds.height, Math.max(bottom, top + 24));

  if (ratio) {
    let width = right - left;
    let height = bottom - top;
    if ((west || east) && (north || south)) {
      height = width / ratio;
    } else if (west || east) {
      height = width / ratio;
      const centerY = (top + bottom) / 2;
      top = centerY - height / 2;
      bottom = centerY + height / 2;
    } else {
      width = height * ratio;
      const centerX = (left + right) / 2;
      left = centerX - width / 2;
      right = centerX + width / 2;
    }

    const widthLimit = (west ? right - bounds.x : bounds.x + bounds.width - left);
    const heightLimit = (north ? bottom - bounds.y : bounds.y + bounds.height - top);
    const scale = Math.min(1, widthLimit / width, heightLimit / height);
    width *= scale;
    height *= scale;
    if (west) left = right - width;
    else right = left + width;
    if (north) top = bottom - height;
    else bottom = top + height;
  }

  return clampRect({ x: left, y: top, width: right - left, height: bottom - top }, bounds);
}

async function decodeImageFile(file: File) {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap as CanvasImageSource,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch {
      // Some browsers do not support createImageBitmap for every accepted image format.
    }
  }

  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("This image could not be decoded on this device."));
      image.src = url;
    });
    return {
      source: image as CanvasImageSource,
      width: image.naturalWidth,
      height: image.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

async function exportCroppedImage(
  file: File,
  crop: CropRect,
  imageBounds: CropRect & { scale: number },
  rotation: number,
): Promise<File> {
  const bitmap = await decodeImageFile(file);
  try {
    const bounds = rotatedSize(bitmap.width, bitmap.height, rotation);
    const source = document.createElement("canvas");
    source.width = Math.max(1, Math.ceil(bounds.width));
    source.height = Math.max(1, Math.ceil(bounds.height));
    const sourceContext = source.getContext("2d");
    if (!sourceContext) throw new Error("Unable to process this image on this device.");
    sourceContext.translate(source.width / 2, source.height / 2);
    sourceContext.rotate((rotation * Math.PI) / 180);
    sourceContext.drawImage(bitmap.source, -bitmap.width / 2, -bitmap.height / 2);

    const cropScale = imageBounds.width / bounds.width;
    const sourceX = Math.max(0, (crop.x - imageBounds.x) / cropScale);
    const sourceY = Math.max(0, (crop.y - imageBounds.y) / cropScale);
    const sourceWidth = Math.min(bounds.width - sourceX, crop.width / cropScale);
    const sourceHeight = Math.min(bounds.height - sourceY, crop.height / cropScale);
    const output = document.createElement("canvas");
    output.width = Math.max(1, Math.round(sourceWidth));
    output.height = Math.max(1, Math.round(sourceHeight));
    const outputContext = output.getContext("2d");
    if (!outputContext) throw new Error("Unable to process this image on this device.");
    outputContext.drawImage(
      source,
      sourceX,
      sourceY,
      sourceWidth,
      sourceHeight,
      0,
      0,
      output.width,
      output.height
    );

    const isOriginal =
      rotation % 360 === 0 &&
      Math.abs(crop.x - imageBounds.x) < 2 &&
      Math.abs(crop.y - imageBounds.y) < 2 &&
      Math.abs(crop.width - imageBounds.width) < 2 &&
      Math.abs(crop.height - imageBounds.height) < 2 &&
      Math.abs(sourceWidth - bitmap.width) < 2 &&
      Math.abs(sourceHeight - bitmap.height) < 2;
    if (isOriginal && output.width === bitmap.width && output.height === bitmap.height) return file;
    const blob = await new Promise<Blob>((resolve, reject) => {
      output.toBlob(
        (result) => result
          ? resolve(result)
          : reject(new Error("Unable to export the cropped image. Please try again.")),
        "image/webp",
        0.94
      );
    });
    const name = file.name.replace(/\.[^.]+$/, "") || "image";
    return new File([blob], `${name}-edited.webp`, { type: blob.type, lastModified: Date.now() });
  } finally {
    bitmap.release();
  }
}

function distance(first: Point, second: Point) {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

function midpoint(first: Point, second: Point): Point {
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
}

const HANDLES: { action: CropAction; className: string; label: string }[] = [
  { action: "nw", className: "-left-3 -top-3 cursor-nwse-resize", label: "Resize top left" },
  { action: "n", className: "left-1/2 -top-3 -translate-x-1/2 cursor-ns-resize", label: "Resize top" },
  { action: "ne", className: "-right-3 -top-3 cursor-nesw-resize", label: "Resize top right" },
  { action: "e", className: "-right-3 top-1/2 -translate-y-1/2 cursor-ew-resize", label: "Resize right" },
  { action: "se", className: "-bottom-3 -right-3 cursor-nwse-resize", label: "Resize bottom right" },
  { action: "s", className: "-bottom-3 left-1/2 -translate-x-1/2 cursor-ns-resize", label: "Resize bottom" },
  { action: "sw", className: "-bottom-3 -left-3 cursor-nesw-resize", label: "Resize bottom left" },
  { action: "w", className: "-left-3 top-1/2 -translate-y-1/2 cursor-ew-resize", label: "Resize left" },
];

export default function ImageCropInput({
  children,
  aspectRatio = "landscape169",
  disabled = false,
  multiple = false,
  onApply,
  onFilesSelected,
}: ImageCropInputProps) {
  const [queue, setQueue] = useState<QueuedImage[]>([]);
  const [fileIndex, setFileIndex] = useState(0);
  const [dimensions, setDimensions] = useState<Point>({ x: 1, y: 1 });
  const [stage, setStage] = useState<Point>({ x: 0, y: 0 });
  const [ratioKey, setRatioKey] = useState<RatioKey>(aspectRatio);
  const [freeAspect, setFreeAspect] = useState(1);
  const [crop, setCrop] = useState<CropRect | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [previewUrl, setPreviewUrl] = useState("");
  const [isPreview, setIsPreview] = useState(false);
  const [moveImageMode, setMoveImageMode] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const pointersRef = useRef(new Map<number, Point>());
  const gestureRef = useRef<Gesture | null>(null);

  const currentImage = queue[fileIndex];
  const currentFile = currentImage?.file;
  const imageUrl = currentImage?.url ?? "";
  const ratio = useMemo(
    () => getRatio(ratioKey, dimensions, rotation, freeAspect),
    [dimensions, freeAspect, ratioKey, rotation]
  );
  const imageBounds = useMemo(() => {
    const bounds = getImageBounds(stage, dimensions, rotation, zoom);
    return { ...bounds, x: bounds.x + pan.x, y: bounds.y + pan.y };
  }, [dimensions, pan, rotation, stage, zoom]);

  const constrainPan = useCallback((nextPan: Point, nextZoom = zoom, cropRect = crop) => {
    if (!cropRect || !stage.x || !stage.y) return nextPan;
    const bounds = getImageBounds(stage, dimensions, rotation, nextZoom);
    return {
      x: Math.max(cropRect.x + cropRect.width - bounds.x - bounds.width, Math.min(nextPan.x, cropRect.x - bounds.x)),
      y: Math.max(cropRect.y + cropRect.height - bounds.y - bounds.height, Math.min(nextPan.y, cropRect.y - bounds.y)),
    };
  }, [crop, dimensions, rotation, stage, zoom]);

  const updateStageSize = useCallback(() => {
    const element = stageRef.current;
    if (element) setStage({ x: element.clientWidth, y: element.clientHeight });
  }, []);

  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const observer = new ResizeObserver(updateStageSize);
    observer.observe(element);
    updateStageSize();
    return () => observer.disconnect();
  }, [updateStageSize, currentFile]);

  useEffect(() => {
    if (!imageUrl) return;
    const image = new Image();
    image.onload = () => {
      setDimensions({ x: image.naturalWidth, y: image.naturalHeight });
      setFreeAspect(image.naturalWidth / image.naturalHeight);
      imageRef.current = image;
    };
    image.onerror = () => setError("This image could not be opened. Please choose another file.");
    image.src = imageUrl;
    return () => {
      image.onload = null;
      image.onerror = null;
      imageRef.current = null;
    };
  }, [imageUrl]);

  useEffect(() => () => {
    queue.forEach((item) => URL.revokeObjectURL(item.url));
  }, [queue]);

  useEffect(() => {
    if (!previewUrl) return;
    return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const image = imageRef.current;
    if (!canvas || !image || !stage.x || !stage.y) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(stage.x * dpr);
    canvas.height = Math.round(stage.y * dpr);
    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, stage.x, stage.y);
    context.save();
    context.translate(
      imageBounds.x + imageBounds.width / 2,
      imageBounds.y + imageBounds.height / 2
    );
    context.rotate((rotation * Math.PI) / 180);
    context.drawImage(
      image,
      (-dimensions.x * imageBounds.scale) / 2,
      (-dimensions.y * imageBounds.scale) / 2,
      dimensions.x * imageBounds.scale,
      dimensions.y * imageBounds.scale
    );
    context.restore();
  }, [dimensions, imageBounds, rotation, stage, imageUrl]);

  useEffect(() => {
    if (!stage.x || !stage.y || !dimensions.x || !dimensions.y) return;
    if (!imageRef.current?.complete) return;
    const bounds = getImageBounds(stage, dimensions, rotation, zoom);
    setCrop((current) => current ?? getInitialCrop(bounds, ratio));
  }, [dimensions, imageUrl, ratio, rotation, stage, zoom]);

  function resetCropState() {
    setRatioKey(aspectRatio);
    setCrop(null);
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
    setPreviewUrl("");
    setIsPreview(false);
    setMoveImageMode(false);
    setError("");
  }

  function closeEditor() {
    setQueue([]);
    setFileIndex(0);
    setPreviewUrl("");
    setError("");
    setIsPreview(false);
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length || (onFilesSelected && !onFilesSelected(files))) return;
    setQueue((multiple ? files : [files[0]]).map((file) => ({ file, url: URL.createObjectURL(file) })));
    setFileIndex(0);
    resetCropState();
  }

  function setRatio(key: RatioKey) {
    setRatioKey(key);
    setIsPreview(false);
    const nextRatio = getRatio(key, dimensions, rotation, freeAspect);
    setCrop(getInitialCrop(imageBounds, nextRatio));
  }

  useEffect(() => {
    const element = stageRef.current;
    if (!element || isPreview || !crop) return;

    const getPoint = (event: PointerEvent): Point => {
      const rect = element.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };

    const handlePointerDown = (event: PointerEvent) => {
      event.preventDefault();
      if (event.isTrusted) element.setPointerCapture(event.pointerId);
      const point = getPoint(event);
      pointersRef.current.set(event.pointerId, point);
      if (pointersRef.current.size >= 2) {
        const [first, second] = Array.from(pointersRef.current.values());
        const center = midpoint(first, second);
        gestureRef.current = {
          kind: "pinch",
          action: "pan",
          startPoint: point,
          startCrop: crop,
          startPan: pan,
          startZoom: zoom,
          initialDistance: distance(first, second),
          anchor: {
            x: (center.x - imageBounds.x) / imageBounds.scale,
            y: (center.y - imageBounds.y) / imageBounds.scale,
          },
        };
        return;
      }

      const target = event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-crop-action]")
        : null;
      const action = (target?.dataset.cropAction as CropAction | undefined) ??
        (moveImageMode ? "pan" : "move");
      gestureRef.current = {
        kind: action === "pan" ? "pan" : "crop",
        action,
        startPoint: point,
        startCrop: crop,
        startPan: pan,
        startZoom: zoom,
      };
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (!pointersRef.current.has(event.pointerId)) return;
      const point = getPoint(event);
      pointersRef.current.set(event.pointerId, point);
      const gesture = gestureRef.current;
      if (!gesture) return;

      if (gesture.kind === "pinch" && pointersRef.current.size >= 2) {
        const [first, second] = Array.from(pointersRef.current.values());
        const newDistance = distance(first, second);
        const center = midpoint(first, second);
        const nextZoom = Math.max(1, Math.min(4, gesture.startZoom * newDistance / (gesture.initialDistance || newDistance)));
        const base = getImageBounds(stage, dimensions, rotation, nextZoom);
        const anchor = gesture.anchor;
        if (anchor) {
          setPan(constrainPan({
            x: center.x - stage.x / 2 + base.width / 2 - anchor.x * base.scale,
            y: center.y - stage.y / 2 + base.height / 2 - anchor.y * base.scale,
          }, nextZoom));
        }
        setZoom(nextZoom);
        setIsPreview(false);
        return;
      }

      const delta = { x: point.x - gesture.startPoint.x, y: point.y - gesture.startPoint.y };
      if (gesture.kind === "pan") {
        setPan(constrainPan({ x: gesture.startPan.x + delta.x, y: gesture.startPan.y + delta.y }));
      } else {
        setCrop(resizeCrop(
          gesture.startCrop,
          gesture.action,
          delta,
          imageBounds,
          ratioKey === "free" ? null : ratio
        ));
      }
      setIsPreview(false);
    };

    const handlePointerUp = (event: PointerEvent) => {
      pointersRef.current.delete(event.pointerId);
      if (pointersRef.current.size < 2) gestureRef.current = null;
      if (pointersRef.current.size === 1) {
        const [point] = Array.from(pointersRef.current.values());
        gestureRef.current = {
          kind: moveImageMode ? "pan" : "crop",
          action: moveImageMode ? "pan" : "move",
          startPoint: point,
          startCrop: crop,
          startPan: pan,
          startZoom: zoom,
        };
      }
    };

    element.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
    return () => {
      element.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, [constrainPan, crop, dimensions, imageBounds, isPreview, moveImageMode, pan, ratio, ratioKey, rotation, stage, zoom]);

  function changeZoom(amount: number) {
    const nextZoom = Math.max(1, Math.min(4, zoom + amount));
    setZoom(nextZoom);
    setPan(constrainPan(pan, nextZoom));
    setIsPreview(false);
  }

  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const direction = event.deltaY < 0 ? 1.08 : 0.92;
      setZoom((currentZoom) => {
        const nextZoom = Math.max(1, Math.min(4, currentZoom * direction));
        setPan((currentPan) => constrainPan(currentPan, nextZoom));
        return nextZoom;
      });
      setIsPreview(false);
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [constrainPan, crop, dimensions, rotation, stage]);

  async function createResult() {
    if (!currentFile || !crop || !stage.x || !stage.y) {
      throw new Error("The crop area is still loading. Please try again.");
    }
    return exportCroppedImage(currentFile, crop, imageBounds, rotation);
  }

  async function showPreview() {
    setProcessing(true);
    setError("");
    try {
      const result = await createResult();
      setPreviewUrl(URL.createObjectURL(result));
      setIsPreview(true);
    } catch (previewError) {
      setError(previewError instanceof Error ? previewError.message : "Could not preview this crop.");
    } finally {
      setProcessing(false);
    }
  }

  async function applyCrop() {
    setProcessing(true);
    setError("");
    try {
      await onApply(await createResult());
      if (fileIndex + 1 < queue.length) {
        resetCropState();
        setFileIndex((index) => index + 1);
      } else {
        closeEditor();
      }
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : "Could not apply this crop.");
    } finally {
      setProcessing(false);
    }
  }

  const cropStyle = crop
    ? {
        left: `${crop.x}px`,
        top: `${crop.y}px`,
        width: `${crop.width}px`,
        height: `${crop.height}px`,
      }
    : undefined;

  return (
    <>
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
        onClick={(event) => {
          if (!disabled && !(event.target instanceof HTMLInputElement)) {
            event.currentTarget.querySelector("input")?.click();
          }
        }}
        onKeyDown={(event) => {
          if (!disabled && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            event.currentTarget.querySelector("input")?.click();
          }
        }}
        className={disabled ? "pointer-events-none opacity-60" : "cursor-pointer"}
      >
        {children}
        <input hidden type="file" accept="image/*" multiple={multiple} disabled={disabled} onChange={handleFileChange} />
      </div>

      {currentFile && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/70 p-2 backdrop-blur-sm sm:p-6">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="image-crop-title"
            className="flex max-h-[98dvh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl sm:max-h-[96dvh]"
          >
            <header className="flex items-start justify-between gap-4 border-b border-slate-200 px-4 py-3 sm:px-7 sm:py-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-secondary">Image editor</p>
                <h2 id="image-crop-title" className="mt-1 text-lg font-semibold text-slate-900">Adjust your image</h2>
                <p className="mt-1 max-w-xl truncate text-xs text-slate-500">
                  {currentFile.name}{queue.length > 1 ? ` · Image ${fileIndex + 1} of ${queue.length}` : ""}
                </p>
              </div>
              <button type="button" onClick={closeEditor} aria-label="Cancel image editing" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900">
                <X size={20} />
              </button>
            </header>

            <div className="grid min-h-0 flex-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_290px]">
              <div className="flex min-h-[280px] items-center justify-center bg-slate-950 p-2 sm:min-h-[420px] sm:p-5">
                {isPreview ? (
                  previewUrl ? (
                    <NextImage src={previewUrl} alt="Cropped image preview" width={1600} height={1200} unoptimized className="max-h-[55vh] max-w-full object-contain" />
                  ) : null
                ) : imageUrl ? (
                  <div
                    ref={stageRef}
                    className="relative h-[40vh] min-h-[260px] max-h-[560px] w-full overflow-hidden select-none touch-none"
                    style={{ touchAction: "none", overscrollBehavior: "contain" }}
                  >
                    <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />
                    {crop && (
                      <div
                        data-crop-action="move"
                        style={cropStyle}
                        className={`absolute border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.48)] ${
                          moveImageMode ? "pointer-events-none" : "cursor-move"
                        }`}
                      >
                        <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                          {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((cell) => (
                            <span key={cell} className={`${cell % 3 < 2 ? "border-r" : ""} ${cell < 6 ? "border-b" : ""} border-white/40`} />
                          ))}
                        </div>
                        {!moveImageMode && HANDLES.map((handle) => (
                          <span
                            key={handle.action}
                            role="presentation"
                            aria-label={handle.label}
                            data-crop-action={handle.action}
                            className={`absolute z-10 block h-6 w-6 rounded-full border-2 border-primary bg-white shadow-md sm:h-4 sm:w-4 ${handle.className}`}
                          />
                        ))}
                      </div>
                    )}
                    <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/55 px-3 py-1 text-[11px] text-white">
                      Drag the crop box or choose Move image
                    </div>
                  </div>
                ) : (
                  <Loader2 className="animate-spin text-white" />
                )}
              </div>

              <div className="space-y-4 p-4 sm:space-y-5 sm:p-5">
                <div>
                  <label htmlFor="crop-ratio" className="mb-2 block text-sm font-semibold text-slate-800">Aspect ratio</label>
                  <select
                    id="crop-ratio"
                    value={ratioKey}
                    onChange={(event) => setRatio(event.target.value as RatioKey)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-secondary"
                  >
                    {RATIO_OPTIONS.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
                  </select>
                </div>

                {ratioKey === "free" && (
                  <p className="text-xs text-slate-500">Drag any corner or edge to freely resize the crop selection.</p>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={!moveImageMode}
                    onClick={() => setMoveImageMode(false)}
                    className={`flex min-h-11 items-center justify-center gap-2 rounded-lg border px-2 text-xs font-semibold ${!moveImageMode ? "border-primary bg-primary/5 text-primary" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}
                  >
                    <Scan size={15} /> Move crop
                  </button>
                  <button
                    type="button"
                    aria-pressed={moveImageMode}
                    onClick={() => setMoveImageMode(true)}
                    className={`flex min-h-11 items-center justify-center gap-2 rounded-lg border px-2 text-xs font-semibold ${moveImageMode ? "border-primary bg-primary/5 text-primary" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}
                  >
                    <Move size={15} /> Move image
                  </button>
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-sm font-semibold text-slate-800">Zoom</span>
                    <span className="text-xs text-slate-500">{zoom.toFixed(1)}×</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" aria-label="Zoom out" onClick={() => changeZoom(-0.15)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50">
                      <ZoomOut size={17} />
                    </button>
                    <input aria-label="Zoom image" type="range" min="1" max="4" step="0.01" value={zoom} onChange={(event) => { const nextZoom = Number(event.target.value); setZoom(nextZoom); setPan(constrainPan(pan, nextZoom)); setIsPreview(false); }} className="w-full accent-secondary" />
                    <button type="button" aria-label="Zoom in" onClick={() => changeZoom(0.15)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50">
                      <ZoomIn size={17} />
                    </button>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">Use pinch-to-zoom on touch screens or the mouse wheel.</p>
                </div>

                <div>
                  <span className="mb-2 block text-sm font-semibold text-slate-800">Rotate</span>
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => { setRotation((value) => value - 90); setPan({ x: 0, y: 0 }); setCrop(null); setIsPreview(false); }} className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50">
                      <RotateCcw size={16} /> Left
                    </button>
                    <button type="button" onClick={() => { setRotation((value) => value + 90); setPan({ x: 0, y: 0 }); setCrop(null); setIsPreview(false); }} className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50">
                      <RotateCw size={16} /> Right
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => { setZoom(1); setRotation(0); setPan({ x: 0, y: 0 }); setRatioKey(aspectRatio); setCrop(null); setMoveImageMode(false); setIsPreview(false); setError(""); }}
                  className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RotateCcw size={15} /> Reset adjustments
                </button>
                {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
              </div>
            </div>

            <footer className="flex flex-col-reverse gap-2 border-t border-slate-200 bg-slate-50 px-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <button type="button" onClick={closeEditor} disabled={processing} className="min-h-11 rounded-lg px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-white disabled:opacity-50">
                Cancel
              </button>
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                {isPreview && (
                  <button type="button" onClick={() => setIsPreview(false)} disabled={processing} className="min-h-11 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100">
                    Back to editor
                  </button>
                )}
                <button type="button" onClick={() => void showPreview()} disabled={processing || isPreview || !crop} className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50">
                  {processing ? <Loader2 size={16} className="animate-spin" /> : <Eye size={16} />} Preview
                </button>
                <button type="button" onClick={() => void applyCrop()} disabled={processing || !crop} className="flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-primary-dark disabled:opacity-50">
                  {processing ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
                  {processing ? "Processing..." : "Apply crop"}
                </button>
              </div>
            </footer>
          </section>
        </div>
      )}
    </>
  );
}
