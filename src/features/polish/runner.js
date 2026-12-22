import { applyFloorText, syncSegment } from './floors.js';
import { PREVIOUS_CHARS } from './generate.js';

// keepResults：整段重新润色时先保留旧结果，请求成功的楼层才被新结果替换，失败时原样留着。
export async function runBatches({ job, batches, generate, signal, isActive, checkpoint, onWait, review = false, redo = false, keepResults = false }) {
    const replacing = redo || keepResults;
    const active = () => isActive() && !signal?.aborted;
    const allFloors = job.segments.flatMap(segment => segment.floors);
    const tail = text => Array.from(text || '').slice(-PREVIOUS_CHARS).join('');
    const previousTail = floor => {
        const previous = allFloors[allFloors.findIndex(item => item.floor === floor) - 1];
        return tail(previous?.polished ?? previous?.original);
    };
    // 前情取这一段之前最近一段写下的摘要；某段没写出摘要时再往前找，都没有就不带。
    const summaryBefore = segment => {
        for (let index = job.segments.indexOf(segment) - 1; index >= 0; index--) {
            const summary = job.segments[index].summary;
            if (typeof summary === 'string' && summary.trim()) return summary;
        }
        return null;
    };
    let failures = 0, failed = false, lastError = null;
    for (const batch of batches) {
        if (!active()) return;
        // 重做按本轮完成量推进，旧结果的 done 状态不能跳过请求。
        const floors = replacing ? batch.floors : batch.floors.filter(floor => floor.status !== 'done');
        const limitBudget = { waitedSeconds: 0 };
        const references = structuredClone(batch.references ?? []);
        for (const floor of floors) floor.status = 'running';
        if (!redo) for (const segment of batch.segments) Object.assign(segment, { status: 'running', error: null });
        await checkpoint(batch.segments);
        let completed = 0, error = null;
        while (completed < floors.length) {
            if (!active()) return;
            const remaining = floors.slice(completed);
            const currentReferences = references.flatMap(reference => {
                const group = remaining.filter(floor => floor.floor >= reference.startFloor && floor.floor <= reference.endFloor);
                if (!group.length) return [];
                return [{ ...reference, startFloor: group[0].floor,
                    previous: group[0].floor === reference.startFloor ? reference.previous : previousTail(group[0].floor) }];
            });
            let result;
            try {
                result = await generate(remaining.map(floor => ({ floor: floor.floor, text: floor.original, cue: floor.cue })), {
                    previousTail: redo ? '' : previousTail(remaining[0].floor),
                    // 续写时带上本段已写完的楼，否则新摘要会漏掉它们。
                    finished: redo ? '' : batch.floors.slice(0, batch.floors.indexOf(remaining[0]))
                        .map(floor => floor.polished ?? '').filter(Boolean).join('\n\n'),
                    summary: summaryBefore(batch.segments[0]),
                    references: currentReferences,
                    // 选楼重做只改个别楼，不重写这一段的前情。
                    wantSummary: !redo,
                }, signal, value => { if (active()) onWait?.(value); }, limitBudget);
            } catch (cause) {
                if (!active()) return;
                error = cause;
                break;
            }
            if (!active()) return;
            for (const [offset, item] of result.completed.entries()) applyFloorText(remaining[offset], item.text);
            completed += result.completed.length;
            // 写到这一段最后一楼的那次请求带回的摘要，就是到这段为止的前情。
            if (!redo && completed === floors.length && result.summary && batch.segments.length === 1) {
                batch.segments[0].summary = result.summary;
            }
            for (const segment of batch.segments) syncSegment(segment);
            // 完整楼层先落盘，保存失败由调用方停止整轮，不能当作模型失败后继续。
            if (result.completed.length) await checkpoint(batch.segments);
            if (!result.completed.length) {
                error = new Error(`第 ${remaining[0].floor} 楼未能完整生成，已保留此前结果，请检查模型输出额度后继续润色`);
                break;
            }
        }
        if (!active()) return;
        for (const floor of floors.slice(completed)) floor.status = replacing && floor.polished != null ? 'done' : 'pending';
        for (const segment of batch.segments) {
            syncSegment(segment);
            if (segment.floors.every(floor => floor.status === 'done')) Object.assign(segment, { status: 'done', error: null });
            else if (!redo) Object.assign(segment, { status: 'failed', error: error?.message || '这段润色失败，请重试' });
        }
        failures = error ? failures + 1 : 0;
        failed ||= Boolean(error);
        if (error) lastError = error;
        job.waitUntil = null;
        await checkpoint(batch.segments);
        if (!active()) return;
        if (failures >= 2) {
            job.status = 'stopped';
            job.stopReason = '连续 2 段润色失败，请检查 API 和提示词后继续';
            await checkpoint();
            return;
        }
    }
    if (!active()) return;
    const pending = job.segments.some(segment => segment.status === 'pending');
    const reviewFailed = review && job.segments[0].status !== 'done';
    // 本来就没有旧结果的段照常标成失败，不提示“已保留”。
    const kept = keepResults && failed && batches.every(batch => batch.segments.every(segment => segment.status === 'done'));
    // 重写第 1 段失败但旧结果还在时也要停下说明，不能当成正常的“看效果”。
    if (reviewFailed || kept || (redo && failed)) job.status = 'stopped';
    else if (review) job.status = 'review';
    else job.status = pending ? 'stopped' : 'finished';
    const cause = lastError?.message ? `：${lastError.message}` : '';
    job.stopReason = reviewFailed ? '第 1 段润色失败，请检查提示后继续'
        : redo && failed ? `部分选中楼层润色失败，已保留原结果，请重新选择这些楼层重做${cause}`
            : kept ? `这一段重新润色失败，没写出来的楼层已保留原结果，可以再点一次「重新润色」${cause}` : null;
    job.waitUntil = null;
    await checkpoint();
}
