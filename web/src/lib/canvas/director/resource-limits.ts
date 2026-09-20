export const DIRECTOR_LIMITS = Object.freeze({ resources: 512, resourceBytes: 100 * 1024 ** 2, totalResourceBytes: 256 * 1024 ** 2, envelopeBytes: 4 * 1024 ** 2, portableBytes: 384 * 1024 ** 2 });

/** Bound eager file reads before parsing or allocating encoded model packages. */
export function assertDirectorSourceFiles(files: readonly { name: string; size: number }[]) {
    let total = 0;
    for (const file of files) {
        if (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > DIRECTOR_LIMITS.resourceBytes) {
            throw Error(`文件“${file.name}”超过 100 MiB 或大小无效，请压缩资源后重新选择`);
        }
        total += file.size;
        if (total > DIRECTOR_LIMITS.totalResourceBytes) throw Error('所选文件合计超过 256 MiB，请只选择主文件和必要关联资源');
    }
}
