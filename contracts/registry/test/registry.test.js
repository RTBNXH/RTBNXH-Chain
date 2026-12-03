const { expect } = require("chai");
const { ethers } = require("hardhat");

// AppRegistry — Phase 6 WS3. Registration records a CLAIM (creator address +
// inscription ID + content hash); verification is computed off-chain by the
// SDK against the inscription's creating transaction and the indexer.
// These tests pin the on-chain half of that model: who may write, what is
// stored, and that history is append-only.
describe("AppRegistry", function () {
  let registry;
  let creator, other, third;
  let idCounter = 0;

  const HASH_A = ethers.keccak256(ethers.toUtf8Bytes("payload-a"));
  const HASH_B = ethers.keccak256(ethers.toUtf8Bytes("payload-b"));
  const HASH_C = ethers.keccak256(ethers.toUtf8Bytes("payload-c"));

  function newId() {
    idCounter += 1;
    return ethers.keccak256(ethers.toUtf8Bytes(`app-inscription-${idCounter}`));
  }

  async function register(from, id, hash = HASH_A, name = "Killah Drum Pad", appType = "text/html", v = [1, 0, 0]) {
    return registry.connect(from).registerApp(id, hash, name, appType, v[0], v[1], v[2]);
  }

  beforeEach(async function () {
    [creator, other, third] = await ethers.getSigners();
    const Factory = await ethers.getContractFactory("AppRegistry");
    registry = await Factory.deploy();
    await registry.waitForDeployment();
  });

  describe("registration", function () {
    it("stores the record: registrant is creator AND initial record owner", async function () {
      const id = newId();
      await register(creator, id);
      const app = await registry.getApp(id);
      expect(app.exists).to.equal(true);
      expect(app.registeredBy).to.equal(creator.address);
      expect(app.recordOwner).to.equal(creator.address);
      expect(app.name).to.equal("Killah Drum Pad");
      expect(app.appType).to.equal("text/html");
      expect(app.registeredAt).to.be.gt(0n);
      expect(await registry.isRegistered(id)).to.equal(true);
    });

    it("records the initial version at index 0", async function () {
      const id = newId();
      await register(creator, id, HASH_A, "App", "text/html", [2, 3, 4]);
      expect(await registry.versionCount(id)).to.equal(1n);
      const v0 = await registry.getVersion(id, 0);
      expect(v0.contentHash).to.equal(HASH_A);
      expect(v0.versionMajor).to.equal(2n);
      expect(v0.versionMinor).to.equal(3n);
      expect(v0.versionPatch).to.equal(4n);
      expect(v0.recordedBy).to.equal(creator.address);
      const latest = await registry.latestVersion(id);
      expect(latest.contentHash).to.equal(HASH_A);
      expect(latest.versionMajor).to.equal(2n);
    });

    it("emits AppRegistered with the full claim", async function () {
      const id = newId();
      await expect(register(creator, id, HASH_A, "App", "text/html", [1, 2, 3]))
        .to.emit(registry, "AppRegistered")
        .withArgs(id, creator.address, HASH_A, "App", "text/html", 1n, 2n, 3n);
    });

    it("rejects a duplicate registration of the same inscription ID", async function () {
      const id = newId();
      await register(creator, id);
      await expect(register(creator, id))
        .to.be.revertedWithCustomError(registry, "AlreadyRegistered")
        .withArgs(id);
      // ... including from a different would-be registrant.
      await expect(register(other, id))
        .to.be.revertedWithCustomError(registry, "AlreadyRegistered")
        .withArgs(id);
    });

    it("rejects a zero inscription ID, zero content hash, and empty name", async function () {
      await expect(
        registry.connect(creator).registerApp(ethers.ZeroHash, HASH_A, "App", "text/html", 1, 0, 0)
      ).to.be.revertedWithCustomError(registry, "ZeroInscriptionId");
      const id = newId();
      await expect(
        registry.connect(creator).registerApp(id, ethers.ZeroHash, "App", "text/html", 1, 0, 0)
      ).to.be.revertedWithCustomError(registry, "ZeroContentHash");
      await expect(
        registry.connect(creator).registerApp(id, HASH_A, "", "text/html", 1, 0, 0)
      ).to.be.revertedWithCustomError(registry, "EmptyName");
    });

    it("getApp on an unregistered ID returns exists == false, versionCount 0", async function () {
      const id = newId();
      const app = await registry.getApp(id);
      expect(app.exists).to.equal(false);
      expect(app.registeredBy).to.equal(ethers.ZeroAddress);
      expect(await registry.isRegistered(id)).to.equal(false);
      expect(await registry.versionCount(id)).to.equal(0n);
      await expect(registry.latestVersion(id))
        .to.be.revertedWithCustomError(registry, "NotRegistered")
        .withArgs(id);
    });
  });

  describe("updates (version history)", function () {
    it("appends versions in order and never rewrites earlier ones", async function () {
      const id = newId();
      await register(creator, id, HASH_A, "App", "text/html", [1, 0, 0]);
      await registry.connect(creator).updateApp(id, HASH_B, 1, 1, 0);
      await registry.connect(creator).updateApp(id, HASH_C, 2, 0, 0);

      expect(await registry.versionCount(id)).to.equal(3n);
      const v0 = await registry.getVersion(id, 0);
      const v1 = await registry.getVersion(id, 1);
      const v2 = await registry.getVersion(id, 2);
      expect(v0.contentHash).to.equal(HASH_A);
      expect(v0.versionMajor).to.equal(1n);
      expect(v1.contentHash).to.equal(HASH_B);
      expect(v1.versionMinor).to.equal(1n);
      expect(v2.contentHash).to.equal(HASH_C);
      expect(v2.versionMajor).to.equal(2n);
      const latest = await registry.latestVersion(id);
      expect(latest.contentHash).to.equal(HASH_C);
    });

    it("emits AppUpdated with the new version index", async function () {
      const id = newId();
      await register(creator, id);
      await expect(registry.connect(creator).updateApp(id, HASH_B, 1, 1, 0))
        .to.emit(registry, "AppUpdated")
        .withArgs(id, creator.address, 1n, HASH_B, 1n, 1n, 0n);
    });

    it("rejects an update by a non-registrant", async function () {
      const id = newId();
      await register(creator, id);
      await expect(registry.connect(other).updateApp(id, HASH_B, 1, 1, 0))
        .to.be.revertedWithCustomError(registry, "NotRegistrant")
        .withArgs(id, other.address);
    });

    it("rejects an update to an unregistered inscription and a zero hash", async function () {
      const id = newId();
      await expect(registry.connect(creator).updateApp(id, HASH_B, 1, 1, 0))
        .to.be.revertedWithCustomError(registry, "NotRegistered")
        .withArgs(id);
      await register(creator, id);
      await expect(registry.connect(creator).updateApp(id, ethers.ZeroHash, 1, 1, 0))
        .to.be.revertedWithCustomError(registry, "ZeroContentHash");
    });

    it("getVersion out of bounds reverts", async function () {
      const id = newId();
      await register(creator, id);
      await expect(registry.getVersion(id, 1)).to.be.reverted;
    });
  });

  describe("record transfer (custody, not authorship, not the inscription)", function () {
    it("moves recordOwner, emits AppRecordTransferred, leaves registeredBy untouched", async function () {
      const id = newId();
      await register(creator, id);
      await expect(registry.connect(creator).transferAppRecord(id, other.address))
        .to.emit(registry, "AppRecordTransferred")
        .withArgs(id, creator.address, other.address);
      const app = await registry.getApp(id);
      expect(app.recordOwner).to.equal(other.address);
      expect(app.registeredBy).to.equal(creator.address);
    });

    it("only the current record owner can transfer; the new owner can transfer onward", async function () {
      const id = newId();
      await register(creator, id);
      await expect(registry.connect(other).transferAppRecord(id, third.address))
        .to.be.revertedWithCustomError(registry, "NotRecordOwner")
        .withArgs(id, other.address);
      await registry.connect(creator).transferAppRecord(id, other.address);
      // The original registrant no longer holds custody...
      await expect(registry.connect(creator).transferAppRecord(id, third.address))
        .to.be.revertedWithCustomError(registry, "NotRecordOwner")
        .withArgs(id, creator.address);
      // ...but the new record owner does.
      await registry.connect(other).transferAppRecord(id, third.address);
      expect((await registry.getApp(id)).recordOwner).to.equal(third.address);
    });

    it("rejects transfer to the zero address and of an unregistered app", async function () {
      const id = newId();
      await expect(registry.connect(creator).transferAppRecord(id, other.address))
        .to.be.revertedWithCustomError(registry, "NotRegistered")
        .withArgs(id);
      await register(creator, id);
      await expect(registry.connect(creator).transferAppRecord(id, ethers.ZeroAddress))
        .to.be.revertedWithCustomError(registry, "ZeroAddress");
    });

    it("authorship does NOT move with custody: transferee cannot update, registrant still can", async function () {
      const id = newId();
      await register(creator, id);
      await registry.connect(creator).transferAppRecord(id, other.address);
      await expect(registry.connect(other).updateApp(id, HASH_B, 1, 1, 0))
        .to.be.revertedWithCustomError(registry, "NotRegistrant")
        .withArgs(id, other.address);
      await registry.connect(creator).updateApp(id, HASH_B, 1, 1, 0);
      expect(await registry.versionCount(id)).to.equal(2n);
    });
  });

  describe("enumeration by creator", function () {
    it("lists every app a creator registered, in registration order, per creator", async function () {
      const id1 = newId();
      const id2 = newId();
      const id3 = newId();
      await register(creator, id1);
      await register(creator, id2);
      await register(other, id3);

      expect(await registry.appsByCreator(creator.address)).to.deep.equal([id1, id2]);
      expect(await registry.appsByCreatorCount(creator.address)).to.equal(2n);
      expect(await registry.appsByCreator(other.address)).to.deep.equal([id3]);
      expect(await registry.appsByCreator(third.address)).to.deep.equal([]);
      expect(await registry.appsByCreatorCount(third.address)).to.equal(0n);
    });

    it("attribution persists after a record transfer", async function () {
      const id = newId();
      await register(creator, id);
      await registry.connect(creator).transferAppRecord(id, other.address);
      // Still attributed to the creator; the transferee gains no attribution.
      expect(await registry.appsByCreator(creator.address)).to.deep.equal([id]);
      expect(await registry.appsByCreator(other.address)).to.deep.equal([]);
    });

    it("two creators registering different inscriptions stay independent", async function () {
      const id1 = newId();
      const id2 = newId();
      await register(creator, id1, HASH_A, "Creator App", "text/html", [1, 0, 0]);
      await register(other, id2, HASH_B, "Other App", "application/json", [0, 1, 0]);
      const a = await registry.getApp(id1);
      const b = await registry.getApp(id2);
      expect(a.registeredBy).to.equal(creator.address);
      expect(b.registeredBy).to.equal(other.address);
      expect((await registry.getVersion(id2, 0)).contentHash).to.equal(HASH_B);
    });
  });
});
