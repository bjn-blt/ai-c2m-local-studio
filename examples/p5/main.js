function setup() {
  createCanvas(640, 400);
}

function draw() {
  background(8);
  translate(width / 2, height / 2);
  noFill();
  stroke(255);
  for (let i = 0; i < 12; i++) {
    rotate(PI / 6);
    ellipse(100, 0, 160 + sin(frameCount * 0.02) * 30, 60);
  }
}
