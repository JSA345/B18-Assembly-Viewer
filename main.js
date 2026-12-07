
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";

// =====================================================
// ASSEMBLY ASSIST - 3D ENGINE
// =====================================================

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

// =====================================================
// THREE.JS VARIABLES
// =====================================================

let scene;
let camera;
let renderer;
let controls;
let loader;

let model = null;
let mixer = null;
let activeAction = null;

let assemblySteps = [];
let modelAnimations = [];

let currentStepIndex = -1;
let isStepFinished = false;
let sequenceStarted = false;

// Cumulative assembly state
let initialSnapshot = null;
let protectedSnapshot = null;
let stepSnapshots = [];

let activeTrackObjectUUIDs = new Set();

let modelBounds = new THREE.Box3();
let modelCenter = new THREE.Vector3();
let modelSize = new THREE.Vector3();

const clock = new THREE.Clock();

// =====================================================
// INITIALIZE VIEWER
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
    scene.add(
        new THREE.HemisphereLight(
            0xffffff,
            0x666666,
            2
        )
    );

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

    // GLB Loader + Draco
    loader = new GLTFLoader();

    const dracoLoader = new DRACOLoader();

    dracoLoader.setDecoderPath(
        "https://www.gstatic.com/draco/versioned/decoders/1.5.7/"
    );

    loader.setDRACOLoader(dracoLoader);

    animate();

    window.addEventListener("resize", resizeViewer);
}

function resizeViewer() {

    if (!camera || !renderer) return;

    const width = viewer.clientWidth;
    const height = viewer.clientHeight;

    if (!width || !height) return;

    camera.aspect = width / height;
    camera.updateProjectionMatrix();

    renderer.setSize(width, height);
}

// =====================================================
// CAPTURE MODEL STATE
// =====================================================

function captureModelState() {

    const snapshot = new Map();

    if (!model) return snapshot;

    model.traverse((object) => {

        snapshot.set(object.uuid, {

            position: object.position.clone(),

            quaternion: object.quaternion.clone(),

            scale: object.scale.clone(),

            visible: object.visible,

            morphTargetInfluences:
                object.morphTargetInfluences
                    ? [...object.morphTargetInfluences]
                    : null

        });

    });

    return snapshot;
}

// =====================================================
// RESTORE MODEL STATE
// =====================================================

function restoreModelState(snapshot, excludedUUIDs = new Set()) {

    if (!model || !snapshot) return;

    model.traverse((object) => {

        if (excludedUUIDs.has(object.uuid)) return;

        const state = snapshot.get(object.uuid);

        if (!state) return;

        object.position.copy(state.position);
        object.quaternion.copy(state.quaternion);
        object.scale.copy(state.scale);
        object.visible = state.visible;

        if (
            state.morphTargetInfluences &&
            object.morphTargetInfluences
        ) {

            object.morphTargetInfluences =
                [...state.morphTargetInfluences];

        }

    });

}

// =====================================================
// FIND OBJECTS ANIMATED BY CURRENT CLIP
// =====================================================

function getAnimatedObjectUUIDs(clip) {

    const objectUUIDs = new Set();

    if (!clip || !model) return objectUUIDs;

    clip.tracks.forEach((track) => {

        try {

            const parsed =
                THREE.PropertyBinding.parseTrackName(track.name);

            const objectName = parsed.nodeName;

            const targetObject = objectName
                ? model.getObjectByName(objectName)
                : model;

            if (targetObject) {

                objectUUIDs.add(targetObject.uuid);

            }

        } catch (error) {

            console.warn(
                "Unable to identify animation track:",
                track.name
            );

        }

    });

    return objectUUIDs;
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

                if (model) {
                    scene.remove(model);
                }

                if (mixer) {
                    mixer.stopAllAction();
                    mixer = null;
                }

                model = gltf.scene;

                scene.add(model);

                modelAnimations = gltf.animations || [];

                mixer = new THREE.AnimationMixer(model);

                // Reset cumulative states
                activeAction = null;
                activeTrackObjectUUIDs.clear();

                initialSnapshot = null;
                protectedSnapshot = null;
                stepSnapshots = [];

                currentStepIndex = -1;
                isStepFinished = false;
                sequenceStarted = false;

                // Model bounds
                modelBounds.setFromObject(model);

                modelBounds.getCenter(modelCenter);
                modelBounds.getSize(modelSize);

                controls.target.copy(modelCenter);

                fitCamera();

                // Save original model state
                initialSnapshot = captureModelState();

                protectedSnapshot = initialSnapshot;

                modelInfo.textContent =
                    file.name + " | " +
                    modelAnimations.length +
                    " animation clips";

                modelStatus.textContent =
                    "Model loaded successfully";

                loading.style.display = "none";

                updateClipInfo();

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
// LOAD EXCEL SEQUENCE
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

        const worksheet =
            workbook.Sheets[workbook.SheetNames[0]];

        const rows = XLSX.utils.sheet_to_json(
            worksheet,
            { defval: "" }
        );

        assemblySteps = rows.map((row) => ({

            number: row["S.No."],

            animationName:
                String(row["Animationnames"] || "").trim(),

            cameraTarget:
                String(row["targetObjectArray"] || "").trim()

        })).filter((step) => step.animationName !== "");

        if (assemblySteps.length === 0) {

            excelStatus.textContent =
                "No valid assembly steps found.";

            return;
        }

        currentStepIndex = -1;
        sequenceStarted = false;
        isStepFinished = false;

        stepSnapshots = [];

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
// START SEQUENCE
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
// FIND ANIMATION
// =====================================================

function findAnimation(name) {

    return modelAnimations.find((clip) => {

        return clip.name.trim().toLowerCase() ===
            name.trim().toLowerCase();

    });

}

// =====================================================
// START ASSEMBLY STEP
// =====================================================

function startStep(index) {

    if (index < 0 || index >= assemblySteps.length) {
        return;
    }

    const isGoingBackward =
        index < currentStepIndex;

    const isReplaying =
        index === currentStepIndex;

    // Stop existing actions before restoring saved state
    mixer.stopAllAction();

    activeAction = null;

    // Restore state before selected step
    if (isGoingBackward || isReplaying) {

        const previousSnapshot =
            index === 0
                ? initialSnapshot
                : stepSnapshots[index - 1];

        protectedSnapshot =
            previousSnapshot || initialSnapshot;

    }

    // Restore cumulative assembly state
    restoreModelState(protectedSnapshot);

    currentStepIndex = index;

    const step = assemblySteps[index];

    isStepFinished = false;

    moveCameraToTarget(step.cameraTarget);

    const clip = findAnimation(step.animationName);

    updateStepInterface();

    if (!clip) {

        clipInfo.textContent =
            "Animation not found in GLB: " +
            step.animationName;

        isStepFinished = true;

        updateButtons();

        return;
    }

    // Identify objects controlled by this animation
    activeTrackObjectUUIDs =
        getAnimatedObjectUUIDs(clip);

    // Create or reuse animation action
    activeAction = mixer.clipAction(clip);

    activeAction.reset();

    activeAction.enabled = true;

    activeAction.setLoop(
        THREE.LoopOnce,
        1
    );

    activeAction.clampWhenFinished = true;

    activeAction.play();

    clipInfo.textContent =
        "Playing: " + clip.name +
        " | Duration: " +
        clip.duration.toFixed(2) +
        " seconds";

    updateButtons();
}

// =====================================================
// ANIMATION FINISHED
// =====================================================

function handleAnimationFinished(event) {

    if (event.action !== activeAction) return;

    // Freeze completed animation
    activeAction.paused = true;

    isStepFinished = true;

    // Save complete model state after this step
    protectedSnapshot = captureModelState();

    stepSnapshots[currentStepIndex] =
        protectedSnapshot;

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
// STEP INTERFACE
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

    stepProgress.style.width =
        (currentNumber / totalSteps) * 100 + "%";

    updateButtons();
}

// =====================================================
// BUTTON STATES
// =====================================================

function updateButtons() {

    previousButton.disabled =
        currentStepIndex <= 0;

    nextButton.disabled =
        !isStepFinished ||
        currentStepIndex >= assemblySteps.length - 1;

    replayButton.disabled =
        currentStepIndex < 0;
}

// =====================================================
// CAMERA TARGET
// =====================================================

function moveCameraToTarget(targetName) {

    if (!model || !controls) return;

    const targetPosition = modelCenter.clone();

    if (
        targetName &&
        targetName.toLowerCase() !== "screencenterdummy"
    ) {

        const targetObject =
            model.getObjectByName(targetName);

        if (targetObject) {

            targetObject.updateWorldMatrix(true, false);

            targetObject.getWorldPosition(targetPosition);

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
// FIT CAMERA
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

        // Preserve completed assembly objects
        if (protectedSnapshot) {

            restoreModelState(
                protectedSnapshot,
                activeTrackObjectUUIDs
            );

        }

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
