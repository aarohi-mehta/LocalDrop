let ws;
let localPeerId;
let activeTargetPeerId;
let peerConnection;
let dataChannel;
let receivedChunks = [];

// Connect to the signaling server via WebSockets
const socketUrl = window.location.protocol === 'https:' ? `wss://${window.location.host}` : `ws://${window.location.host}`;
ws = new WebSocket(socketUrl);

ws.onmessage = async (event) => {
    const data = JSON.parse(event.data);

    switch(data.type) {
        case 'peer-list':
            updatePeerList(data.peers);
            break;
        case 'offer':
            await handleOffer(data.sender, data.payload);
            break;
        case 'answer':
            await handleAnswer(data.payload);
            break;
        case 'ice-candidate':
            await handleCandidate(data.payload);
            break;
    }
};

function updatePeerList(peers) {
    const container = document.getElementById('peers-container');
    container.innerHTML = '';
    
    if (peers.length === 0) {
        container.innerHTML = '<p class="text-sm text-slate-500 italic">No other devices found on this Wi-Fi yet.</p>';
        document.getElementById('transfer-box').classList.add('hidden');
        return;
    }

    peers.forEach(peerId => {
        const btn = document.createElement('button');
        btn.className = "w-full text-left bg-slate-700 hover:bg-indigo-600 p-3 rounded-xl font-medium transition flex justify-between items-center";
        btn.innerHTML = `<span>💻 Device (${peerId})</span> <span class="text-xs bg-slate-900 px-2 py-1 rounded text-slate-400">Connect</span>`;
        btn.onclick = () => selectPeer(peerId);
        container.appendChild(btn);
    });
}

function selectPeer(peerId) {
    activeTargetPeerId = peerId;
    document.getElementById('target-peer-name').innerText = peerId;
    document.getElementById('transfer-box').classList.remove('hidden');
    initiateWebRTCConnection(peerId);
}

// Prepare WebRTC configuration
const config = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };

function initiateWebRTCConnection(targetId) {
    peerConnection = new RTCPeerConnection(config);
    
    // Create the data channel for file transfer
    dataChannel = peerConnection.createDataChannel("fileTransfer");
    setupDataChannelHandlers();

    // Find paths to connect across the network
    peerConnection.onicecandidate = (event) => {
        if (event.candidate) {
            ws.send(JSON.stringify({ type: 'ice-candidate', target: targetId, payload: event.candidate }));
        }
    };

    // Create a connection offer
    peerConnection.createOffer().then(offer => {
        peerConnection.setLocalDescription(offer);
        ws.send(JSON.stringify({ type: 'offer', target: targetId, payload: offer }));
    });
}

async function handleOffer(senderId, offer) {
    activeTargetPeerId = senderId;
    peerConnection = new RTCPeerConnection(config);

    peerConnection.onicecandidate = (event) => {
        if (event.candidate) {
            ws.send(JSON.stringify({ type: 'ice-candidate', target: senderId, payload: event.candidate }));
        }
    };

    // Listen for incoming data channel
    peerConnection.ondatachannel = (event) => {
        dataChannel = event.channel;
        setupDataChannelHandlers();
    };

    await peerConnection.setRemoteDescription(new RTCSessionDescription(offer));
    const answer = await peerConnection.createAnswer();
    await peerConnection.setLocalDescription(answer);
    
    ws.send(JSON.stringify({ type: 'answer', target: senderId, payload: answer }));
}

async function handleAnswer(answer) {
    await peerConnection.setRemoteDescription(new RTCSessionDescription(answer));
}

async function handleCandidate(candidate) {
    await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
}

function setupDataChannelHandlers() {
    dataChannel.binaryType = 'arraybuffer';
    
    dataChannel.onopen = () => {
        document.getElementById('status-text').innerText = "🔒 Secure P2P Channel Connected!";
        document.getElementById('status-text').className = "text-xs text-emerald-400 mt-2 text-center";
    };

    // Handle receiving raw binary file data
    dataChannel.onmessage = (event) => {
        if (typeof event.data === 'string') {
            // First message contains file metadata (name and size)
            const meta = JSON.parse(event.data);
            window.incomingFileMeta = meta;
            receivedChunks = [];
            document.getElementById('progress-bar-container').classList.remove('hidden');
            return;
        }

        // Otherwise, it is an incoming binary chunk
        receivedChunks.push(event.data);
        
        if (receivedChunks.length > 0 && window.incomingFileMeta) {
            // Primitive download completion checker
            const totalBytesReceived = receivedChunks.reduce((acc, chunk) => acc + chunk.byteLength, 0);
            const progress = (totalBytesReceived / window.incomingFileMeta.size) * 100;
            document.getElementById('progress-bar').style.width = `${progress}%`;

            if (totalBytesReceived >= window.incomingFileMeta.size) {
                // Assembly line complete! Download the file to user's machine
                const blob = new Blob(receivedChunks);
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = window.incomingFileMeta.name;
                a.click();
                
                document.getElementById('status-text').innerText = `✅ Received: ${window.incomingFileMeta.name}`;
                document.getElementById('progress-bar-container').classList.add('hidden');
            }
        }
    };
}

// Triggering the file transfer when a file is selected
document.getElementById('file-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file || !dataChannel || dataChannel.readyState !== 'open') return;

    document.getElementById('progress-bar-container').classList.remove('hidden');
    document.getElementById('status-text').innerText = "Sending file...";

    // 1. Send metadata string first
    dataChannel.send(JSON.stringify({ name: file.name, size: file.size }));

    // 2. Read and slice file into 16KB data packets (safe WebRTC buffer size)
    const chunkSize = 16384; 
    let offset = 0;

    const reader = new FileReader();
    
    const readSlice = (currentOffset) => {
        const slice = file.slice(offset, currentOffset + chunkSize);
        reader.readAsArrayBuffer(slice);
    };

    reader.onload = (event) => {
        dataChannel.send(event.target.result);
        offset += event.target.result.byteLength;
        
        const progress = (offset / file.size) * 100;
        document.getElementById('progress-bar').style.width = `${progress}%`;

        if (offset < file.size) {
            // Keep reading until file completes
            readSlice(offset);
        } else {
            document.getElementById('status-text').innerText = "🚀 Sent Successfully!";
            document.getElementById('progress-bar-container').classList.add('hidden');
        }
    };

    readSlice(0);
});

// Helper to show your own generated ID on screen
ws.onopen = () => {
    setTimeout(() => {
        localPeerId = ws.url.split('/').pop() || "Connected";
        document.getElementById('my-id').innerText = "Active Channel";
    }, 500);
};