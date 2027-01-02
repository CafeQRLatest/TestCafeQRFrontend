import { createReconnectListener, markConnectionOnline } from '../networkState';

const state = (offline) => ({ detail: { offline } });

describe('createReconnectListener', () => {
  const setup = (initiallyOffline = false) => {
    const onLost = jest.fn();
    const onReconnect = jest.fn();
    return { onLost, onReconnect, listener: createReconnectListener({ initiallyOffline, onLost, onReconnect }) };
  };

  it('ignores the "online" that every successful request announces', () => {
    const { listener, onReconnect } = setup();
    window.addEventListener('cafeqr-network-state', listener);

    markConnectionOnline();
    markConnectionOnline();

    window.removeEventListener('cafeqr-network-state', listener);
    expect(onReconnect).not.toHaveBeenCalled();
  });

  it('reports a lost connection and then one reconnect', () => {
    const { listener, onLost, onReconnect } = setup();

    listener(state(true));
    listener(state(false));
    listener(state(false));

    expect(onLost).toHaveBeenCalledTimes(1);
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });

  it('treats the first "online" as a reconnect when the page started offline', () => {
    const { listener, onReconnect } = setup(true);

    listener(state(false));

    expect(onReconnect).toHaveBeenCalledTimes(1);
  });
});
