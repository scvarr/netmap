import {prepareView} from './prepare.mjs';
import {indexBuffers} from './spatial.mjs';

postMessage({type: 'ready'});
onmessage = ({data: {request, revision, bytes, kind, view}}) => {
  try {
    const result = prepareView(bytes, kind, view, () => postMessage({type: 'processing', request, revision}));
    postMessage({type: 'result', request, revision, result, sentAt: performance.timeOrigin + performance.now()},
      indexBuffers(result.index));
  } catch (error) {
    postMessage({type: 'error', request, revision, error: String(error)});
  }
};
