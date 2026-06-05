console.log("script.js loaded ✅");

const modal = document.getElementById("tryonModal");
const video = document.getElementById("cameraFeed");
const canvas = document.getElementById("overlayCanvas");
const ctx = canvas.getContext("2d");

let stream = null;
let mpCamera = null;
let pose = null;

let garment = new Image();     // current garment PNG
garment.crossOrigin = "anonymous";

// -------------------- OPEN TRY-ON --------------------
document.addEventListener("click", async (e) => {
  const btn = e.target.closest(".tryon-btn");
  if (!btn) return;

  // pick garment from clicked card
  const card = btn.closest(".product-card");
  const garmentPath = card?.dataset?.garment;

  if (garmentPath) {
    garment.src = garmentPath;
  } else {
    // fallback: use product image as garment (will look like a rectangle)
    const img = card?.querySelector(".product-img");
    if (img) garment.src = img.src;
  }

  modal.style.display = "flex";

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user" },
      audio: false
    });

    video.srcObject = stream;
    await video.play();

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    startPose();
  } catch (err) {
    console.error(err);
    alert("Camera blocked ❌ Allow camera permission.");
  }
});

// -------------------- CLOSE TRY-ON --------------------
document.addEventListener("click", (e) => {
  const closeBtn = e.target.closest(".close-btn");
  const outside = e.target === modal;
  if (!closeBtn && !outside) return;

  modal.style.display = "none";

  stopPose();

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (stream) {
    stream.getTracks().forEach(t => t.stop());
    stream = null;
  }
  video.srcObject = null;
});

// -------------------- POSE START/STOP --------------------
function startPose() {
  if (typeof Pose === "undefined" || typeof Camera === "undefined") {
    alert("MediaPipe scripts not loaded ❌ Check pose.js + camera_utils.js");
    return;
  }

  pose = new Pose({
    locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/pose/${file}`,
  });

  pose.setOptions({
    modelComplexity: 1,
    smoothLandmarks: true,
    minDetectionConfidence: 0.6,
    minTrackingConfidence: 0.6,
  });

  pose.onResults(onResults);

  mpCamera = new Camera(video, {
    onFrame: async () => {
      if (modal.style.display !== "flex") return;
      await pose.send({ image: video });
    },
    width: video.videoWidth,
    height: video.videoHeight
  });

  mpCamera.start();
}

function stopPose() {
  if (mpCamera && mpCamera.stop) mpCamera.stop();
  mpCamera = null;
  pose = null;
}

// -------------------- MAIN DRAW (NECK ALIGNMENT) --------------------
function onResults(results) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!results.poseLandmarks) return;

  const lm = results.poseLandmarks;

  // Landmarks
  const nose = lm[0];               // used for neck estimate
  const Ls = lm[11], Rs = lm[12];
  const Lh = lm[23], Rh = lm[24];

  if ((Ls.visibility ?? 1) < 0.5 || (Rs.visibility ?? 1) < 0.5) return;

  const W = canvas.width, H = canvas.height;

  // ✅ Mirror fix: since video is mirrored via CSS, flip landmark X
  const Lsx = (1 - Ls.x) * W, Lsy = Ls.y * H;
  const Rsx = (1 - Rs.x) * W, Rsy = Rs.y * H;

  const Lhy = Lh.y * H;
  const Rhy = Rh.y * H;

  // Centers
  const shoulderCX = (Lsx + Rsx) / 2;
  const shoulderCY = (Lsy + Rsy) / 2;
  const hipCY = (Lhy + Rhy) / 2;

  // Measurements
  const shoulderDist = Math.hypot(Rsx - Lsx, Rsy - Lsy);
  const torsoHeight = Math.max(140, hipCY - shoulderCY);

  // Rotation (tilt)
  const angle = Math.atan2(Rsy - Lsy, Rsx - Lsx);

  // ✅ NECK DETECTION (estimate)
  // Neck is between nose and shoulder center (slightly closer to shoulders)
  let neckY = shoulderCY - torsoHeight * 0.10; // fallback estimate

  if (nose) {
  const noseY = nose.y * H;

  // Pull anchor closer to the nose (higher than before)
  neckY = (noseY * 0.55) + (shoulderCY * 0.45);

  // Force it clearly above the shoulders
  neckY = Math.min(neckY, shoulderCY - 25);

  // Extra lift based on body size
  neckY -= shoulderDist * 0.3;
}


  // Garment size (fit to body)
  const gW = shoulderDist * 1.65;
  const gH = torsoHeight * 1.45;

  // ✅ Anchor at neck (top of garment starts at neck)
  const x = shoulderCX;
  const y = neckY;

  if (!garment.complete || garment.naturalWidth === 0) return;

  // Debug point at neck (optional)
  // ctx.fillStyle = "lime";
  // ctx.beginPath();
  // ctx.arc(x, y, 6, 0, Math.PI * 2);
  // ctx.fill();

  // 2.5D render from neck down
  drawGarmentPseudo3D(garment, x, y, gW, gH, angle, torsoHeight);
}

// -------------------- PSEUDO 3D GARMENT DRAW --------------------
function drawGarmentPseudo3D(img, cx, cy, width, height, angle, torsoHeight) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);

  // shadow behind garment
  ctx.save();
  ctx.globalAlpha = 0.25;
  ctx.filter = "blur(10px)";
  ctx.drawImage(img, -width / 2 + 8, 10, width, height); // start at top (neck)
  ctx.restore();

  // pseudo perspective
  const topW = width * 1.03;
  const botW = width * 0.88;
  const topY = 0;           // ✅ start at neck
  const slices = 28;

  for (let i = 0; i < slices; i++) {
    const t0 = i / slices;
    const t1 = (i + 1) / slices;

    const sy0 = t0 * img.height;
    const syH = (t1 - t0) * img.height;

    const y0 = topY + t0 * height;
    const yH = (t1 - t0) * height;

    const w0 = topW + (botW - topW) * t0;
    const w1 = topW + (botW - topW) * t1;
    const w = (w0 + w1) / 2;

    ctx.drawImage(
      img,
      0, sy0, img.width, syH,
      -w / 2, y0, w, yH
    );
  }

  // highlight
  ctx.save();
  ctx.globalAlpha = 0.18;
  const grad = ctx.createLinearGradient(-width/2, 0, width/2, 0);
  grad.addColorStop(0, "rgba(255,255,255,0.0)");
  grad.addColorStop(0.45, "rgba(255,255,255,0.25)");
  grad.addColorStop(0.55, "rgba(255,255,255,0.18)");
  grad.addColorStop(1, "rgba(255,255,255,0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(-width/2, 0, width, height);
  ctx.restore();

  // side darkening
  ctx.save();
  ctx.globalAlpha = 0.12;
  const grad2 = ctx.createLinearGradient(-width/2, 0, width/2, 0);
  grad2.addColorStop(0, "rgba(0,0,0,0.25)");
  grad2.addColorStop(0.2, "rgba(0,0,0,0.0)");
  grad2.addColorStop(0.8, "rgba(0,0,0,0.0)");
  grad2.addColorStop(1, "rgba(0,0,0,0.25)");
  ctx.fillStyle = grad2;
  ctx.fillRect(-width/2, 0, width, height);
  ctx.restore();

  ctx.restore();
} 