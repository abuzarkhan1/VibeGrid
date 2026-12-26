export type SpringConfig = {
  readonly stiffness: number;
  readonly damping: number;
};

export const SPRING_SOFT: SpringConfig = { stiffness: 170, damping: 19 };
export const SPRING_SNAPPY: SpringConfig = { stiffness: 320, damping: 24 };
export const SPRING_LIQUID_OPEN: SpringConfig = { stiffness: 190, damping: 19 };
export const SPRING_LIQUID_CLOSE: SpringConfig = { stiffness: 280, damping: 33 };

export class SpringSolver {
  value: number;
  target: number;
  velocity = 0;
  private config: SpringConfig;

  constructor(initial: number, config: SpringConfig = SPRING_SNAPPY) {
    this.value = initial;
    this.target = initial;
    this.config = config;
  }

  to(target: number, reducedMotion = false, config?: SpringConfig): void {
    this.target = target;
    if (config) this.config = config;
    if (reducedMotion) {
      this.value = target;
      this.velocity = 0;
    }
  }

  step(dtSeconds: number): boolean {
    const dt = Math.min(1 / 30, Math.max(0.001, dtSeconds));
    const force =
      -this.config.stiffness * (this.value - this.target) -
      this.config.damping * this.velocity;
    this.velocity += force * dt;
    this.value += this.velocity * dt;
    if (Math.abs(this.velocity) < 0.01 && Math.abs(this.value - this.target) < 0.005) {
      this.value = this.target;
      this.velocity = 0;
      return false;
    }
    return true;
  }
}
