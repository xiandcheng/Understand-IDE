import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ProjectScanner } from "./scanner.js";

export interface FileWrite {
  path: string;
  before: string | null;
  after: string | null;
}
interface Journal {
  id: string;
  state: "prepared" | "committed" | "rolled-back" | "conflict";
  writes: FileWrite[];
}
export function atomicText(file: string, content: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    const fd = fs.openSync(
      tmp,
      "wx",
      fs.existsSync(file) ? fs.statSync(file).mode : 0o600,
    );
    try {
      fs.writeFileSync(fd, content, "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}

/** Write-ahead journal includes source, baseline and proposal metadata in one recovery unit. */
export class TransactionManager {
  private directory: string;
  constructor(private scanner: ProjectScanner) {
    this.directory = path.join(scanner.ideDir, "transactions");
    fs.mkdirSync(this.directory, { recursive: true });
  }
  private absolute(relative: string) {
    const abs = this.scanner.resolveSafePath(relative);
    if (!abs) throw new Error(`无效事务路径：${relative}`);
    return abs;
  }
  read(relative: string): string | null {
    const abs = this.absolute(relative);
    return fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null;
  }
  private write(relative: string, content: string | null) {
    const abs = this.absolute(relative);
    if (content === null) fs.rmSync(abs, { force: true });
    else atomicText(abs, content);
  }
  private save(journal: Journal) {
    atomicText(
      path.join(this.directory, journal.id + ".json"),
      JSON.stringify(journal),
    );
  }
  private rollback(journal: Journal) {
    // Do not overwrite edits made after the interrupted transaction.
    if (
      journal.writes.some((w) => {
        const disk = this.read(w.path);
        return disk !== w.before && disk !== w.after;
      })
    ) {
      journal.state = "conflict";
      this.save(journal);
      throw new Error(
        `事务恢复冲突 ${journal.id}：保留磁盘修改，需人工处理 transactions 日志`,
      );
    }
    for (const write of [...journal.writes].reverse()) {
      if (this.read(write.path) === write.after)
        this.write(write.path, write.before);
    }
    journal.state = "rolled-back";
    this.save(journal);
  }
  private locked<T>(run: () => T): T {
    const file = path.join(this.directory, "operation.lock");
    if (fs.existsSync(file)) {
      let pid: number;
      try {
        pid = Number(fs.readFileSync(file, "utf8"));
      } catch {
        throw new Error("事务锁正在建立");
      }
      if (!Number.isInteger(pid) || pid <= 0)
        throw new Error("事务锁无效，需人工核实");
      try {
        process.kill(pid, 0);
        throw new Error("另一个审批事务正在运行");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      }
      fs.unlinkSync(file);
    }
    const fd = fs.openSync(file, "wx");
    try {
      fs.writeFileSync(fd, String(process.pid));
      fs.fsyncSync(fd);
      return run();
    } finally {
      fs.closeSync(fd);
      fs.unlinkSync(file);
    }
  }
  recover() {
    return this.locked(() => this.recoverUnlocked());
  }
  private recoverUnlocked() {
    for (const name of fs
      .readdirSync(this.directory)
      .filter((n) => n.endsWith(".json"))) {
      const journal = JSON.parse(
        fs.readFileSync(path.join(this.directory, name), "utf8"),
      ) as Journal;
      if (journal.state === "prepared" || journal.state === "conflict")
        this.rollback(journal);
    }
  }
  commit(writes: FileWrite[], afterWrite?: (index: number) => void) {
    return this.locked(() => this.commitUnlocked(writes, afterWrite));
  }
  private commitUnlocked(
    writes: FileWrite[],
    afterWrite?: (index: number) => void,
  ) {
    this.recoverUnlocked();
    if (new Set(writes.map((w) => w.path)).size !== writes.length)
      throw new Error("重复事务路径");
    for (const write of writes)
      if (this.read(write.path) !== write.before)
        throw new Error(`版本冲突：${write.path}`);
    const journal: Journal = {
      id: crypto.randomUUID(),
      state: "prepared",
      writes,
    };
    this.save(journal);
    try {
      writes.forEach((write, index) => {
        if (this.read(write.path) !== write.before)
          throw new Error(`写入前版本冲突：${write.path}`);
        this.write(write.path, write.after);
        afterWrite?.(index);
      });
      journal.state = "committed";
      this.save(journal);
      return journal.id;
    } catch (error) {
      this.rollback(journal);
      throw error;
    }
  }
}
