function createRoomPhotoPreview() {
  const panel = document.getElementById("room-photo-preview");
  const frame = panel.querySelector(".room-photo-frame");
  const image = frame.querySelector("img");
  const message = frame.querySelector("p");
  const controls = panel.querySelector(".room-photo-controls");
  const [previous, playback, next] = controls.querySelectorAll("button");
  const count = controls.querySelector("output");
  let catalog, timer, animation;
  let renderVersion = 0;
  let photos = [], index = 0, version = 0, paused = false, heldPointer = null;

  function showMessage(text) {
    image.hidden = true;
    message.textContent = text;
    message.hidden = false;
  }

  function schedule() {
    clearTimeout(timer);
    if (photos.length > 1 && !paused && heldPointer === null) {
      timer = setTimeout(() => step(1), 5000);
    }
  }

  function render(direction = 0) {
    controls.hidden = photos.length <= 1;
    count.textContent = `${index + 1} / ${photos.length}`;
    playback.textContent = paused ? "播放照片" : "暫停輪播";
    message.hidden = true;
    image.hidden = false;
    animation?.cancel();
    const frameVersion = ++renderVersion;
    image.src = photos[index];
    image.decode().catch(() => {
      if (frameVersion === renderVersion) showMessage("無法載入這張照片");
    });
    if (direction && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      animation = image.animate([
        {transform: `translateX(${direction * 12}%)`, opacity: .6},
        {transform: "translateX(0)", opacity: 1},
      ], {duration: 260, easing: "ease-out"});
    }
    schedule();
  }

  function step(direction) {
    if (photos.length <= 1) return;
    index = (index + direction + photos.length) % photos.length;
    render(direction);
  }

  previous.onclick = () => step(-1);
  next.onclick = () => step(1);
  playback.onclick = () => {
    paused = !paused;
    playback.textContent = paused ? "播放照片" : "暫停輪播";
    schedule();
  };
  frame.addEventListener("pointerdown", event => {
    if (photos.length <= 1 || event.button !== 0 || heldPointer !== null) return;
    heldPointer = event.pointerId;
    frame.setPointerCapture(event.pointerId);
    schedule();
  });
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
    frame.addEventListener(name, event => {
      if (event.pointerId !== heldPointer) return;
      heldPointer = null;
      schedule();
    });
  }
  frame.addEventListener("contextmenu", event => {
    if (heldPointer !== null) event.preventDefault();
  });

  return async function loadRoomPhotos(room) {
    const request = ++version;
    ++renderVersion;
    clearTimeout(timer);
    animation?.cancel();
    photos = [];
    index = 0;
    heldPointer = null;
    controls.hidden = true;
    panel.hidden = !room;
    if (!room) return;
    showMessage("正在載入教室照片…");
    try {
      photos = room.photo_urls?.filter(Boolean) ?? [];
      if (!photos.length) {
        catalog ??= fetch("/static/school-room-photos.json").then(response => {
          if (!response.ok) throw new Error("Photo catalog unavailable");
          return response.json();
        }).catch(error => {
          catalog = undefined;
          throw error;
        });
        const entries = (await catalog)[room.code] ?? [];
        if (request !== version) return;
        photos = entries.map(photo => photo.image_url).filter(Boolean);
      }
      if (photos.length) render();
      else showMessage("此教室尚無照片");
    } catch {
      if (request === version) showMessage("無法載入教室照片");
    }
  };
}
