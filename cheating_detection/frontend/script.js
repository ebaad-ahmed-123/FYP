const video = document.getElementById("video");
const statusBox = document.getElementById("statusBox");
const summaryBox = document.getElementById("summaryBox");

// ---------- STEP 1: Start camera ----------
async function startCamera() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const cams = devices.filter(d => d.kind === "videoinput");
    const constraints = {
      video: { deviceId: cams[0]?.deviceId || undefined, facingMode: "user" },
      audio: false
    };
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    video.srcObject = stream;
  } catch (err) {
    console.error("Camera error:", err);
    statusBox.innerText = "Camera access failed";
  }
}
startCamera();

// ---------- STEP 2: Counters ----------
let counters = {
  face_not_present: 0,
  multiple_faces: 0,
  gaze_not_center: 0,
  head_not_center: 0,
  device_time_sec: 0 // total seconds any device is visible
};

// Stabilization maps
let gazeLast = "center";
let gazeChangeTime = 0;
let headLast = "center";
let headChangeTime = 0;

const STABLE_TIME = 300; // ms for gaze/head stabilization
const DURATION = 20000; // 20 seconds total
let startTime = null;
let stopSending = false;

// ---------- DEVICE TIME TRACKING ----------
let deviceStartTime = null; // timestamp when device appears

video.addEventListener("play", () => {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");

  const sendFrame = async () => {
    if (video.paused || video.ended) return;

    if (!startTime) startTime = Date.now();
    const elapsed = Date.now() - startTime;

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    if (!stopSending) {
      const frameData = canvas.toDataURL("image/jpeg");

      try {
        const res = await fetch("http://localhost:8000/process_frame", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ frame: frameData })
        });

        const data = await res.json();
        const result = data.result;

        // ---------- STABILIZE GAZE ----------
        if (result.gaze !== gazeLast) {
          gazeChangeTime = Date.now();
          gazeLast = result.gaze;
        }
        if (Date.now() - gazeChangeTime >= STABLE_TIME) {
          if (result.gaze !== "center") counters.gaze_not_center++;
        }

        // ---------- STABILIZE HEAD ----------
        if (result.head_pose !== headLast) {
          headChangeTime = Date.now();
          headLast = result.head_pose;
        }
        if (Date.now() - headChangeTime >= STABLE_TIME) {
          if (result.head_pose !== "center") counters.head_not_center++;
        }

        // ---------- Other counters ----------
        if (!result.face_present) counters.face_not_present++;
        if (result.multiple_faces) counters.multiple_faces++;

        // ---------- DEVICE TIME TRACKING ----------
        const now = Date.now();
        if (result.device_present) {
          if (deviceStartTime === null) {
            deviceStartTime = now; // device appeared, start counting
          }
        } else {
          if (deviceStartTime !== null) {
            counters.device_time_sec += (now - deviceStartTime) / 1000;
            deviceStartTime = null;
          }
        }

        statusBox.innerText = JSON.stringify(result, null, 2);

      } catch (err) {
        console.error("Backend error:", err);
      }
    }

    // ---------- Stop sending after DURATION ----------
    if (elapsed >= DURATION && !stopSending) {
      stopSending = true;

      // Add remaining device time if still present
      const now = Date.now();
      if (deviceStartTime !== null) {
        counters.device_time_sec += (now - deviceStartTime) / 1000;
        deviceStartTime = null;
      }

      // Round device_time_sec to nearest second
      counters.device_time_sec = Math.round(counters.device_time_sec);

      summaryBox.innerText = "Detection Summary (20s):\n" + JSON.stringify(counters, null, 2);
      console.log("Detection stopped, summary:", counters);
    }

    requestAnimationFrame(sendFrame);
  };

  sendFrame();
});
