/** Job indices ordered by when they finish on their network's work clock. */
export class WorkQueue {
  private readonly ends: number[] = [];
  private readonly jobs: number[] = [];

  public get size(): number {
    return this.jobs.length;
  }

  public get nextEnd(): number {
    return this.ends[0];
  }

  public get next(): number {
    return this.jobs[0];
  }

  public add(job: number, end: number): void {
    let at = this.jobs.length;
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (this.ends[parent] <= end) break;
      this.place(at, this.jobs[parent], this.ends[parent]);
      at = parent;
    }
    this.place(at, job, end);
  }

  public removeNext(): void {
    const job = this.jobs.pop()!;
    const end = this.ends.pop()!;
    const { length } = this.jobs;
    if (!length) return;
    let at = 0;
    for (;;) {
      let child = at * 2 + 1;
      if (child >= length) break;
      if (child + 1 < length && this.ends[child + 1] < this.ends[child]) child++;
      if (this.ends[child] >= end) break;
      this.place(at, this.jobs[child], this.ends[child]);
      at = child;
    }
    this.place(at, job, end);
  }

  private place(at: number, job: number, end: number): void {
    this.jobs[at] = job;
    this.ends[at] = end;
  }
}
