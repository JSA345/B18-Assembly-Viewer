
import * as THREE from "three";

import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { OrbitControls } from "three/addons/controls/OrbitControls.js";

import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";


// =====================================================
// ASSEMBLY ASSIST - 3D ENGINE
// =====================================================

// HTML Elements
const viewer = document.getElementById("viewer");
const loading = document.getElementById("loading");

const modelFile = document.getElementById("modelFile");
const excelFile = document.getElementById("excelFile");

const modelStatus = document.getElementById("modelStatus");
const modelInfo = document.getElementById("modelInfo");
const excelStatus = document.getElementById("excelStatus");

const stepTitle = document.getElementById("stepTitle");
const stepAnimation = document.getElementById("stepAnimation");
const stepCamera = document.getElementById("stepCamera");
const stepProgress = document.getElementById("stepProgress");
const clipInfo = document.getElementById("clipInfo");

const previousButton = document.getElementById("previousStep");
const nextButton = document.getElementById("nextStep");
const replayButton = document.getElementById("replayStep");

// Three.js variables
let scene;
let camera;
let renderer;
let controls;
let loader;

let model = null;
let mixer = null;
let activeAction = null;
let stepActions = [];
let assemblySteps = [];
let currentStepIndex = -1;

let isStepFinished = false;
let sequenceStarted = false;

let modelAnimations = [];
let modelBounds = new THREE.Box3();
let modelCenter = new THREE.Vector3();
let modelSize = new THREE.Vector3();

const clock = new THREE.Clock();

// =====================================================
// INITIALIZE 3D VIEWER
// =====================================================

function initializeViewer() {

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x20242b);

    camera = new THREE.PerspectiveCamera(
        45,
        viewer.clientWidth / viewer.clientHeight,
        0.1,
        10000
    );

    camera.position.set(5, 4, 7);

    renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false
    });

    renderer.setPixelRatio(
        Math.min(window.devicePixelRatio, 2)
    );

    renderer.setSize(
        viewer.clientWidth,
        viewer.clientHeight
    );

    renderer.outputColorSpace = THREE.SRGBColorSpace;

    viewer.appendChild(renderer.domElement);

    // Lighting
    const ambientLight = new THREE.HemisphereLight(
        0xffffff,
        0x666666,
        2
    );

    scene.add(ambientLight);

    const mainLight = new THREE.DirectionalLight(
        0xffffff,
        2
    );

    mainLight.position.set(5, 10, 7);
    scene.add(mainLight);

    const fillLight = new THREE.DirectionalLight(
        0xffffff,
        1
    );

    fillLight.position.set(-5, 4, -5);
    scene.add(fillLight);

    // Orbit Controls
    controls = new OrbitControls(
        camera,
        renderer.domElement
    );

    controls.enableDamping = true;
    controls.dampingFactor = 0.08;

    controls.enablePan = true;
    controls.enableZoom = true;
    controls.enableRotate = true;

    controls.target.set(0, 0, 0);

   loader = new GLTFLoader();

// Draco Compression Support
    loader = new GLTFLoader();
const dracoLoader = new DRACOLoader();

dracoLoader.setDecoderPath(
    "https://www.gstatic.com/draco/versioned/decoders/1.5.7/"
);

loader.setDRACOLoader(dracoLoader);

    // Animation loop
    animate();

    // Responsive viewer
    window.addEventListener("resize", resizeViewer);
}

function resizeViewer() {

    if (!camera || !renderer) return;

    const width = viewer.clientWidth;
    const height = viewer.clientHeight;

    if (width === 0 || height === 0) return;

    camera.aspect = width / height;
    camera.updateProjectionMatrix();

    renderer.setSize(width, height);
}

// =====================================================
// LOAD GLB MODEL
// =====================================================

modelFile.addEventListener("change", async (event) => {

    const file = event.target.files[0];

    if (!file) return;

    if (!file.name.toLowerCase().endsWith(".glb")) {
        modelStatus.textContent =
            "Please select a single-file GLB model.";
        return;
    }

    loading.style.display = "flex";
    modelStatus.textContent = "Loading model...";

    try {

        const arrayBuffer = await file.arrayBuffer();

        loader.parse(
            arrayBuffer,
            "",
            (gltf) => {

                // Remove previous model
                if (model) {
                    scene.remove(model);
                }

                if (mixer) {
                    mixer.stopAllAction();
                    mixer = null;
                }

                activeAction = null;

                model = gltf.scene;

                scene.add(model);

                modelAnimations = gltf.animations || [];

                mixer = new THREE.AnimationMixer(model);

                // Model bounds
                modelBounds.setFromObject(model);

                modelBounds.getCenter(modelCenter);
                modelBounds.getSize(modelSize);

                // Initial camera
                controls.target.copy(modelCenter);

                fitCamera();

                // Model information
                modelInfo.textContent =
                    file.name + " | " +
                    modelAnimations.length +
                    " animation clips";

                modelStatus.textContent = "Model loaded successfully";

                loading.style.display = "none";

                updateClipInfo();

                // Start sequence if Excel is ready
                startSequenceIfReady();

            },
            (error) => {

                console.error(error);

                loading.style.display = "none";

                modelStatus.textContent =
                    "Unable to load GLB model.";
            }
        );

    } catch (error) {

        console.error(error);

        loading.style.display = "none";

        modelStatus.textContent =
            "Model loading failed.";
    }
});

// =====================================================
// LOAD EXCEL ASSEMBLY SEQUENCE
// =====================================================

excelFile.addEventListener("change", async (event) => {

    const file = event.target.files[0];

    if (!file) return;

    if (typeof XLSX === "undefined") {

        excelStatus.textContent =
            "Excel library not available.";

        return;
    }

    try {

        const arrayBuffer = await file.arrayBuffer();

        const workbook = XLSX.read(
            arrayBuffer,
            { type: "array" }
        );

        const sheetName = workbook.SheetNames[0];

        const worksheet = workbook.Sheets[sheetName];

        const rows = XLSX.utils.sheet_to_json(
            worksheet,
            { defval: "" }
        );

        // Read Excel columns
        assemblySteps = rows
            .map((row) => {

                return {

                    number: row["S.No."],

                    animationName:
                        String(row["Animationnames"] || "").trim(),

                    cameraTarget:
                        String(row["targetObjectArray"] || "").trim()

                };

            })
            .filter((step) => {

                return step.animationName !== "";

            });

        if (assemblySteps.length === 0) {

            excelStatus.textContent =
                "No valid assembly steps found.";

            return;
        }

        currentStepIndex = -1;
        sequenceStarted = false;

        excelStatus.textContent =
            file.name + " | " +
            assemblySteps.length +
            " assembly steps loaded";

        clipInfo.textContent =
            "Excel sequence loaded successfully.";

        startSequenceIfReady();

    } catch (error) {

        console.error(error);

        excelStatus.textContent =
            "Unable to read Excel file.";
    }
});

// =====================================================
// START SEQUENCE WHEN BOTH FILES ARE READY
// =====================================================

function startSequenceIfReady() {

    if (!model || !mixer || assemblySteps.length === 0) {
        return;
    }

    if (sequenceStarted) return;

    sequenceStarted = true;

    startStep(0);
}

// =====================================================
// FIND ANIMATION CLIP
// =====================================================

function findAnimation(name) {

    return modelAnimations.find((clip) => {

        return clip.name.trim().toLowerCase() ===
            name.trim().toLowerCase();

    });
}


// =====================================================
// START ASSEMBLY STEP - CUMULATIVE ANIMATION
// =====================================================

function startStep(index) {

    if (index < 0 || index >= assemblySteps.length) {
        return;
    }

    const previousStepIndex = currentStepIndex;

    // If moving backward, remove animations after selected step
    if (index < previousStepIndex) {

        for (let i = index + 1; i < stepActions.length; i++) {

            if (stepActions[i]) {
                stepActions[i].stop();
                stepActions[i] = null;
            }
        }
    }

    currentStepIndex = index;

    const step = assemblySteps[index];

    isStepFinished = false;

    // Camera target
    moveCameraToTarget(step.cameraTarget);

    // Find required animation
    const clip = findAnimation(step.animationName);

    // Update interface
    updateStepInterface();

    if (!clip) {

        clipInfo.textContent =
            "Animation not found in GLB: " +
            step.animationName;

        isStepFinished = true;

        updateButtons();

        return;
    }

    // Get or create a separate action for this step
    if (!stepActions[index]) {

        stepActions[index] =
            mixer.clipAction(clip.clone());
    }

    activeAction = stepActions[index];

    // Replay only the current animation
    activeAction.reset();

    activeAction.setLoop(
        THREE.LoopOnce,
        1
    );

    activeAction.clampWhenFinished = true;

    activeAction.play();

    clipInfo.textContent =
        "Playing: " + clip.name +
        " | Duration: " +
        clip.duration.toFixed(2) + " seconds";

    updateButtons();
}

// =====================================================
// ANIMATION FINISHED EVENT
// =====================================================

function handleAnimationFinished(event) {

    if (event.action !== activeAction) return;

    isStepFinished = true;

    clipInfo.textContent =
        "Step completed. Click Next to continue.";

    updateButtons();
}

function updateClipInfo() {

    if (!mixer) return;

    mixer.removeEventListener(
        "finished",
        handleAnimationFinished
    );

    mixer.addEventListener(
        "finished",
        handleAnimationFinished
    );
}

// =====================================================
// NEXT STEP
// =====================================================

nextButton.addEventListener("click", () => {

    if (!isStepFinished) return;

    const nextIndex = currentStepIndex + 1;

    if (nextIndex < assemblySteps.length) {

        startStep(nextIndex);

    }

});

// =====================================================
// PREVIOUS STEP
// =====================================================

previousButton.addEventListener("click", () => {

    const previousIndex = currentStepIndex - 1;

    if (previousIndex >= 0) {

        startStep(previousIndex);

    }

});

// =====================================================
// REPLAY CURRENT STEP
// =====================================================

replayButton.addEventListener("click", () => {

    if (currentStepIndex >= 0) {

        startStep(currentStepIndex);

    }

});

// =====================================================
// UPDATE STEP INTERFACE
// =====================================================

function updateStepInterface() {

    const step = assemblySteps[currentStepIndex];

    const totalSteps = assemblySteps.length;

    const currentNumber = currentStepIndex + 1;

    stepTitle.textContent =
        "Step " + currentNumber +
        " / " + totalSteps;

    stepAnimation.textContent =
        step.animationName;

    stepCamera.textContent =
        "Camera: " +
        (step.cameraTarget || "Model Center");

    const progress =
        (currentNumber / totalSteps) * 100;

    stepProgress.style.width =
        progress + "%";

    updateButtons();
}

// =====================================================
// BUTTON STATES
// =====================================================

function updateButtons() {

    previousButton.disabled =
        currentStepIndex <= 0;

    // Option A:
    // Next enabled only after animation finishes
    nextButton.disabled =
        !isStepFinished ||
        currentStepIndex >= assemblySteps.length - 1;

    replayButton.disabled =
        currentStepIndex < 0 ||
        !activeAction;
}

// =====================================================
// CAMERA TARGET DUMMY
// =====================================================

function moveCameraToTarget(targetName) {

    if (!model || !controls) return;

    let targetPosition = new THREE.Vector3();

    // Default model center
    targetPosition.copy(modelCenter);

    if (
        targetName &&
        targetName.toLowerCase() !== "screencenterdummy"
    ) {

        const targetObject =
            model.getObjectByName(targetName);

        if (targetObject) {

            targetObject.updateWorldMatrix(true, false);

            targetObject.getWorldPosition(
                targetPosition
            );

        } else {

            console.warn(
                "Camera dummy not found:",
                targetName
            );

            clipInfo.textContent =
                "Camera dummy not found: " +
                targetName +
                " | Using model center.";

        }

    }

    // Move camera while maintaining current viewing angle
    const offset = new THREE.Vector3();

    offset.subVectors(
        camera.position,
        controls.target
    );

    camera.position.copy(
        targetPosition.clone().add(offset)
    );

    controls.target.copy(targetPosition);

    controls.update();
}

// =====================================================
// FIT MODEL IN CAMERA
// =====================================================

function fitCamera() {

    if (!model) return;

    const maxDimension = Math.max(
        modelSize.x,
        modelSize.y,
        modelSize.z
    );

    const distance = maxDimension * 1.8;

    camera.position.set(
        modelCenter.x + distance,
        modelCenter.y + distance * 0.7,
        modelCenter.z + distance
    );

    camera.near = Math.max(maxDimension / 1000, 0.01);
    camera.far = Math.max(maxDimension * 100, 1000);

    camera.updateProjectionMatrix();

    controls.target.copy(modelCenter);

    controls.update();
}

// =====================================================
// CAMERA VIEWS
// =====================================================

function setCameraView(view) {

    if (!model) return;

    const distance = Math.max(
        modelSize.x,
        modelSize.y,
        modelSize.z
    ) * 2;

    const center = modelCenter;

    camera.up.set(0, 1, 0);

    switch (view) {

        case "front":

            camera.position.set(
                center.x,
                center.y,
                center.z + distance
            );

            break;

        case "side":

            camera.position.set(
                center.x + distance,
                center.y,
                center.z
            );

            break;

        case "top":

            camera.up.set(0, 0, -1);

            camera.position.set(
                center.x,
                center.y + distance,
                center.z
            );

            break;

        case "iso":

            camera.position.set(
                center.x + distance,
                center.y + distance * 0.7,
                center.z + distance
            );

            break;
    }

    controls.target.copy(center);

    camera.lookAt(center);

    controls.update();
}

// Camera buttons
document.getElementById("frontView").addEventListener(
    "click",
    () => setCameraView("front")
);

document.getElementById("sideView").addEventListener(
    "click",
    () => setCameraView("side")
);

document.getElementById("topView").addEventListener(
    "click",
    () => setCameraView("top")
);

document.getElementById("isoView").addEventListener(
    "click",
    () => setCameraView("iso")
);

// =====================================================
// FULLSCREEN
// =====================================================

document.getElementById("fullscreen").addEventListener(
    "click",
    async () => {

        try {

            if (!document.fullscreenElement) {

                await viewer.requestFullscreen();

            } else {

                await document.exitFullscreen();

            }

        } catch (error) {

            console.error("Fullscreen error:", error);

        }

    }
);

// =====================================================
// RENDER LOOP
// =====================================================

function animate() {

    requestAnimationFrame(animate);

    const delta = clock.getDelta();

    if (mixer) {

        mixer.update(delta);

    }

    if (controls) {

        controls.update();

    }

    if (renderer && scene && camera) {

        renderer.render(scene, camera);

    }
}

// =====================================================
// START APPLICATION
// =====================================================

initializeViewer();

